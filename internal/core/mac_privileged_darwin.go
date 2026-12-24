//go:build darwin

package core

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

type macDesktopRunner struct{ commandRunner }

type privilegedPromptOutput struct{ data []byte }

func (b *privilegedPromptOutput) Write(data []byte) (int, error) {
	n := len(data)
	remaining := (16 << 10) - len(b.data)
	if remaining > 0 {
		b.data = append(b.data, data[:min(remaining, n)]...)
	}
	return n, nil
}

func NewDesktopRunner() Runner { return macDesktopRunner{} }

func shellPrivilegedQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", "'\"'\"'") + "'" }
func applePrivilegedQuote(s string) string {
	return "\"" + strings.ReplaceAll(strings.ReplaceAll(s, "\\", "\\\\"), "\"", "\\\"") + "\""
}

func privilegedPeerUID(conn *net.UnixConn) (uint32, error) {
	raw, err := conn.SyscallConn()
	if err != nil {
		return 0, err
	}
	var uid uint32
	var sockErr error
	err = raw.Control(func(fd uintptr) {
		cred, e := unix.GetsockoptXucred(int(fd), unix.SOL_LOCAL, unix.LOCAL_PEERCRED)
		sockErr = e
		if e == nil {
			uid = cred.Uid
		}
	})
	if err != nil {
		return 0, err
	}
	return uid, sockErr
}

func dialPrivilegedDaemon(ctx context.Context, socketPath string, timeout time.Duration) (*net.UnixConn, error) {
	d := net.Dialer{Timeout: timeout}
	raw, err := d.DialContext(ctx, "unix", socketPath)
	if err != nil {
		return nil, err
	}
	conn, ok := raw.(*net.UnixConn)
	if !ok {
		_ = raw.Close()
		return nil, errors.New("Некорректный тип сокета помощника TUN")
	}
	uid, err := privilegedPeerUID(conn)
	if err != nil || uid != 0 {
		_ = conn.Close()
		return nil, errors.New("Помощник TUN не подтвердил права root")
	}
	return conn, nil
}

func probePrivilegedDaemon(ctx context.Context, socketPath string, inst Installation) (bool, error) {
	conn, err := dialPrivilegedDaemon(ctx, socketPath, 2*time.Second)
	if err != nil {
		return false, err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	wire := &privilegedWire{conn: conn}
	if err := wire.send(privilegedFrame{Kind: "hello"}); err != nil {
		return false, err
	}
	reply, err := readPrivilegedFrame(conn)
	if err != nil {
		return false, err
	}
	return daemonSupportsInstallation(reply, inst), nil
}

func installPrivilegedDaemonViaPrompt(ctx context.Context) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	uid := os.Geteuid()
	if uid <= 0 {
		return errors.New("Установка помощника TUN требует запуска от обычного пользователя")
	}
	command := "/usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin " +
		shellPrivilegedQuote(exe) + " " + privilegedInstallFlag + " " + strconv.Itoa(uid)
	script := "do shell script " + applePrivilegedQuote(command) + " with administrator privileges"
	prompt := exec.CommandContext(ctx, "/usr/bin/osascript", "-e", script)
	promptOutput := &privilegedPromptOutput{}
	prompt.Stderr = promptOutput
	if err := prompt.Run(); err != nil {
		if ctx.Err() != nil {
			return errors.New("Время ожидания прав администратора macOS истекло")
		}
		message := strings.TrimSpace(string(promptOutput.data))
		if strings.Contains(message, "(-128)") {
			return errors.New("Запрос прав администратора macOS отменён")
		}
		if message != "" {
			return fmt.Errorf("Не удалось установить службу помощника TUN macOS: %s", message)
		}
		return fmt.Errorf("Не удалось получить права администратора macOS: %w", err)
	}
	return nil
}

func (macDesktopRunner) StartPrivileged(ctx context.Context, i Installation, c Config, controller, secret string, mixedPort int, output io.Writer) (Process, error) {
	r := privilegedRequest{Installation: i, Config: c, Controller: controller, Secret: secret, MixedPort: mixedPort}
	// The helper must never receive a caller-selected executable path.
	r.Installation.Path = ""
	if err := r.validate(); err != nil {
		return nil, err
	}
	ok, _ := probePrivilegedDaemon(ctx, macHelperSocket, r.Installation)
	if !ok {
		if err := installPrivilegedDaemonViaPrompt(ctx); err != nil {
			return nil, err
		}
		deadline := time.Now().Add(10 * time.Second)
		for {
			if ready, _ := probePrivilegedDaemon(ctx, macHelperSocket, r.Installation); ready {
				break
			}
			if time.Now().After(deadline) {
				return nil, errors.New("Служба помощника TUN macOS не запустилась вовремя")
			}
			select {
			case <-ctx.Done():
				return nil, errors.New("Время ожидания службы помощника TUN macOS истекло")
			case <-time.After(100 * time.Millisecond):
			}
		}
	}
	conn, err := dialPrivilegedDaemon(ctx, macHelperSocket, 5*time.Second)
	if err != nil {
		return nil, err
	}
	connected := false
	defer func() {
		if !connected {
			_ = conn.Close()
		}
	}()
	wire := &privilegedWire{conn: conn}
	if err = wire.send(privilegedFrame{Kind: "start", Request: &r}); err != nil {
		return nil, err
	}
	// Startup cancellation closes the lease, but after success the manager's
	// operation context is intentionally detached from the connected session.
	ready := make(chan error, 1)
	go func() {
		for {
			f, e := readPrivilegedFrame(conn)
			if e != nil {
				ready <- e
				return
			}
			switch f.Kind {
			case "log":
				if output != nil {
					_, _ = output.Write(f.Data)
				}
			case "started":
				ready <- nil
				return
			case "exit":
				ready <- errors.New(f.Error)
				return
			default:
				ready <- errors.New("Некорректный ответ помощника TUN")
				return
			}
		}
	}()
	select {
	case err = <-ready:
		if err != nil {
			return nil, err
		}
	case <-ctx.Done():
		return nil, errors.New("Запуск помощника TUN отменён или превысил время ожидания")
	}
	process := &privilegedProcess{wire: wire, done: make(chan struct{})}
	connected = true
	go process.read(output)
	return process, nil
}

func writeRootFile(path string, data []byte, mode os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".yoru-tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	keep := false
	defer func() {
		if !keep {
			_ = os.Remove(tmpPath)
		}
	}()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Chown(0, 0); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}
	keep = true
	return nil
}

func parseAllowedUID(raw string) (uint32, error) {
	v, err := strconv.ParseUint(raw, 10, 32)
	if err != nil || v == 0 {
		return 0, errors.New("Некорректный UID пользователя помощника TUN")
	}
	return uint32(v), nil
}

func installPrivilegedDaemon(uid uint32) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	binData, err := os.ReadFile(exe)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(macHelperDir, 0755); err != nil {
		return err
	}
	if err := os.Chown(macHelperDir, 0, 0); err != nil {
		return err
	}
	if err := os.Chmod(macHelperDir, 0755); err != nil {
		return err
	}
	if err := writeRootFile(macHelperBin, binData, 0755); err != nil {
		return err
	}
	// Re-sign the standalone helper binary so it does not keep the .app bundle's
	// Info.plist requirement when launched directly by launchd.
	_ = exec.Command("/usr/bin/codesign", "--force", "--sign", "-", "--identifier", macHelperLabel, macHelperBin).Run()
	plist := renderLaunchDaemonPlist(macHelperBin, uid)
	if err := writeRootFile(macHelperPlist, plist, 0644); err != nil {
		return err
	}
	_ = exec.Command("/bin/launchctl", "bootout", "system/"+macHelperLabel).Run()
	var bootstrapErr error
	for attempt := 0; attempt < 8; attempt++ {
		out, err := exec.Command("/bin/launchctl", "bootstrap", "system", macHelperPlist).CombinedOutput()
		if err == nil {
			bootstrapErr = nil
			break
		}
		bootstrapErr = fmt.Errorf("launchctl bootstrap: %w (%s)", err, strings.TrimSpace(string(out)))
		time.Sleep(250 * time.Millisecond)
	}
	if bootstrapErr != nil {
		return bootstrapErr
	}
	_ = exec.Command("/bin/launchctl", "kickstart", "-k", "system/"+macHelperLabel).Run()
	return nil
}

func uninstallPrivilegedDaemon() error {
	clearMacTUNDNS()
	_ = exec.Command("/bin/launchctl", "bootout", "system/"+macHelperLabel).Run()
	var errs error
	for _, p := range []string{macHelperPlist, macHelperBin, macHelperSocket} {
		if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
			errs = errors.Join(errs, err)
		}
	}
	return errs
}

func runPrivilegedDaemonMain(allowedUID uint32) error {
	clearMacTUNDNS()
	defer clearMacTUNDNS()
	if info, err := os.Lstat(macHelperSocket); err == nil {
		if info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return errors.New("Недопустимый файл сокета помощника TUN")
		}
		if err := os.Remove(macHelperSocket); err != nil {
			return err
		}
	}
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: macHelperSocket, Net: "unix"})
	if err != nil {
		return err
	}
	defer func() {
		_ = listener.Close()
		_ = os.Remove(macHelperSocket)
	}()
	if err := os.Chmod(macHelperSocket, 0666); err != nil {
		return err
	}
	verifyPeer := func(c net.Conn) error {
		uc, ok := c.(*net.UnixConn)
		if !ok {
			return errors.New("Некорректный тип соединения")
		}
		uid, err := privilegedPeerUID(uc)
		if err != nil || uid != allowedUID {
			return errors.New("Доступ к помощнику TUN разрешён только владельцу установки")
		}
		return nil
	}
	resolver := func(session context.Context, i Installation) ([]byte, error) {
		ctx, cancel := context.WithTimeout(session, 5*time.Minute)
		defer cancel()
		return privilegedCoreBinary(ctx, i)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	defer cancel()
	return servePrivilegedDaemon(ctx, listener, verifyPeer, "/private/var/tmp", resolver, commandRunner{})
}

// HandlePrivilegedCore must run before GUI creation or reading user settings.
func HandlePrivilegedCore(args []string) (bool, error) {
	if len(args) == 0 || !isPrivilegedFlag(args[0]) {
		return false, nil
	}
	switch args[0] {
	case privilegedInstallFlag:
		if len(args) != 2 || os.Geteuid() != 0 {
			return true, errors.New("Установка помощника TUN требует прав root")
		}
		uid, err := parseAllowedUID(args[1])
		if err != nil {
			return true, err
		}
		return true, installPrivilegedDaemon(uid)
	case privilegedUninstallFlag:
		if len(args) != 1 || os.Geteuid() != 0 {
			return true, errors.New("Удаление помощника TUN требует прав root")
		}
		return true, uninstallPrivilegedDaemon()
	case privilegedDaemonFlag:
		if len(args) != 3 || args[1] != "--uid" || os.Geteuid() != 0 {
			return true, errors.New("Служба помощника TUN требует запуска от root с --uid")
		}
		uid, err := parseAllowedUID(args[2])
		if err != nil {
			return true, err
		}
		return true, runPrivilegedDaemonMain(uid)
	case privilegedCoreFlag:
		// Legacy one-shot session mode retained for smoke tests and compatibility.
		if len(args) != 2 || os.Geteuid() != 0 {
			return true, errors.New("Помощник TUN требует отдельный root-сеанс")
		}
		socket := args[1]
		dir := filepath.Dir(socket)
		if !filepath.IsAbs(socket) || filepath.Base(socket) != "control.sock" || !strings.HasPrefix(filepath.Base(dir), "yoru-session-") || (filepath.Dir(dir) != "/tmp" && filepath.Dir(dir) != "/private/tmp") {
			return true, errors.New("Недопустимый адрес сеанса TUN")
		}
		dirInfo, err := os.Lstat(dir)
		if err != nil {
			return true, err
		}
		socketInfo, err := os.Lstat(socket)
		if err != nil {
			return true, err
		}
		dirStat, ok := dirInfo.Sys().(*syscall.Stat_t)
		if !ok {
			return true, errors.New("Не удалось проверить владельца сеанса TUN")
		}
		socketStat, ok := socketInfo.Sys().(*syscall.Stat_t)
		if !ok || !dirInfo.IsDir() || dirInfo.Mode().Perm() != 0700 || socketInfo.Mode()&os.ModeSocket == 0 || socketInfo.Mode().Perm() != 0600 || dirStat.Uid == 0 || socketStat.Uid != dirStat.Uid {
			return true, errors.New("Недопустимые права каталога сеанса TUN")
		}
		conn, err := net.DialUnix("unix", nil, &net.UnixAddr{Name: socket, Net: "unix"})
		if err != nil {
			return true, err
		}
		defer conn.Close()
		uid, err := privilegedPeerUID(conn)
		if err != nil || uid != dirStat.Uid {
			return true, errors.New("Владелец GUI не совпадает с владельцем сеанса TUN")
		}
		_ = conn.SetReadDeadline(time.Now().Add(10 * time.Second))
		f, err := readPrivilegedFrame(conn)
		if err != nil {
			return true, err
		}
		_ = conn.SetReadDeadline(time.Time{})
		if f.Kind != "start" || f.Request == nil || f.Request.Installation.Path != "" {
			return true, errors.New("Некорректный запрос запуска TUN")
		}
		resolver := func(session context.Context, i Installation) ([]byte, error) {
			ctx, cancel := context.WithTimeout(session, 5*time.Minute)
			defer cancel()
			return privilegedCoreBinary(ctx, i)
		}
		session, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
		defer cancel()
		err = runPrivilegedSession(session, conn, *f.Request, "/private/var/tmp", resolver, commandRunner{})
		if err != nil {
			_ = (&privilegedWire{conn: conn}).send(privilegedFrame{Kind: "exit", Error: err.Error()})
		}
		return true, err
	}
	return false, nil
}
