//go:build linux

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

type linuxDesktopRunner struct{ commandRunner }

type privilegedPromptOutput struct{ data []byte }

func (b *privilegedPromptOutput) Write(data []byte) (int, error) {
	n := len(data)
	remaining := (16 << 10) - len(b.data)
	if remaining > 0 {
		b.data = append(b.data, data[:min(remaining, n)]...)
	}
	return n, nil
}

func NewDesktopRunner() Runner { return linuxDesktopRunner{} }

func privilegedPeerUID(conn *net.UnixConn) (uint32, error) {
	raw, err := conn.SyscallConn()
	if err != nil {
		return 0, err
	}
	var uid uint32
	var sockErr error
	err = raw.Control(func(fd uintptr) {
		cred, e := unix.GetsockoptUcred(int(fd), unix.SOL_SOCKET, unix.SO_PEERCRED)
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

func hasLinuxSystemd() bool {
	if info, err := os.Stat("/run/systemd/system"); err != nil || !info.IsDir() {
		return false
	}
	_, err := exec.LookPath("systemctl")
	return err == nil
}

func findPkexec() string {
	if p, err := exec.LookPath("pkexec"); err == nil {
		return p
	}
	for _, candidate := range []string{"/usr/bin/pkexec", "/bin/pkexec"} {
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	return ""
}

// stageExecutableForRoot copies the running executable out of a user-private
// AppImage FUSE mount (/tmp/.mount_*) into /tmp so root (pkexec) can execute it.
func stageExecutableForRoot() (string, func(), error) {
	exe, err := os.Executable()
	if err != nil {
		return "", func() {}, err
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	if os.Getenv("APPIMAGE") == "" && !strings.HasPrefix(exe, "/tmp/.mount_") {
		return exe, func() {}, nil
	}
	data, err := os.ReadFile(exe)
	if err != nil {
		return "", func() {}, err
	}
	tmp, err := os.CreateTemp("/tmp", "yoru-helper-stage-*")
	if err != nil {
		return "", func() {}, err
	}
	stagePath := tmp.Name()
	cleanup := func() { _ = os.Remove(stagePath) }
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		cleanup()
		return "", func() {}, err
	}
	if err := tmp.Chmod(0755); err != nil {
		_ = tmp.Close()
		cleanup()
		return "", func() {}, err
	}
	if err := tmp.Close(); err != nil {
		cleanup()
		return "", func() {}, err
	}
	return stagePath, cleanup, nil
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
	pkexec := findPkexec()
	if pkexec == "" {
		exe, _ := os.Executable()
		return fmt.Errorf("Не найден pkexec (polkit). Установите polkit или выдайте права TUN: sudo setcap cap_net_admin,cap_net_bind_service+ep %q", exe)
	}
	uid := os.Geteuid()
	if uid <= 0 {
		return errors.New("Установка помощника TUN требует запуска от обычного пользователя")
	}
	exe, cleanup, err := stageExecutableForRoot()
	if err != nil {
		return err
	}
	defer cleanup()
	cmd := exec.CommandContext(ctx, pkexec, exe, privilegedInstallFlag, strconv.Itoa(uid))
	promptOut := &privilegedPromptOutput{}
	cmd.Stderr = promptOut
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return errors.New("Время ожидания прав администратора истекло")
		}
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) && (exitErr.ExitCode() == 126 || exitErr.ExitCode() == 127) {
			return errors.New("Запрос прав администратора отменён")
		}
		msg := strings.TrimSpace(string(promptOut.data))
		if msg != "" {
			return fmt.Errorf("Не удалось установить службу помощника TUN: %s", msg)
		}
		return fmt.Errorf("Не удалось получить права администратора (pkexec): %w", err)
	}
	return nil
}

func startLinuxSessionViaPkexec(ctx context.Context, r privilegedRequest, output io.Writer) (Process, error) {
	pkexec := findPkexec()
	if pkexec == "" {
		exe, _ := os.Executable()
		return nil, fmt.Errorf("Не найден pkexec (polkit). Установите polkit или выдайте права TUN: sudo setcap cap_net_admin,cap_net_bind_service+ep %q", exe)
	}
	exe, cleanupStage, err := stageExecutableForRoot()
	if err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp("/tmp", "yoru-session-")
	if err != nil {
		cleanupStage()
		return nil, err
	}
	if err := os.Chmod(dir, 0700); err != nil {
		_ = os.RemoveAll(dir)
		cleanupStage()
		return nil, err
	}
	socketPath := filepath.Join(dir, "control.sock")
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: socketPath, Net: "unix"})
	if err != nil {
		_ = os.RemoveAll(dir)
		cleanupStage()
		return nil, err
	}
	if err := os.Chmod(socketPath, 0600); err != nil {
		_ = listener.Close()
		_ = os.RemoveAll(dir)
		cleanupStage()
		return nil, err
	}
	cmd := exec.Command(pkexec, exe, privilegedCoreFlag, socketPath)
	promptOut := &privilegedPromptOutput{}
	cmd.Stderr = promptOut
	if err := cmd.Start(); err != nil {
		_ = listener.Close()
		_ = os.RemoveAll(dir)
		cleanupStage()
		return nil, fmt.Errorf("Не удалось запустить pkexec: %w", err)
	}
	cmdDone := make(chan error, 1)
	go func() { cmdDone <- cmd.Wait() }()

	acceptCh := make(chan *net.UnixConn, 1)
	acceptErr := make(chan error, 1)
	go func() {
		_ = listener.SetDeadline(time.Now().Add(90 * time.Second))
		c, e := listener.AcceptUnix()
		if e != nil {
			acceptErr <- e
			return
		}
		acceptCh <- c
	}()

	var conn *net.UnixConn
	select {
	case conn = <-acceptCh:
	case e := <-acceptErr:
		_ = listener.Close()
		_ = os.RemoveAll(dir)
		cleanupStage()
		return nil, fmt.Errorf("Помощник TUN не подключился: %w", e)
	case e := <-cmdDone:
		_ = listener.Close()
		_ = os.RemoveAll(dir)
		cleanupStage()
		var exitErr *exec.ExitError
		if errors.As(e, &exitErr) && (exitErr.ExitCode() == 126 || exitErr.ExitCode() == 127) {
			return nil, errors.New("Запрос прав администратора отменён")
		}
		msg := strings.TrimSpace(string(promptOut.data))
		if msg != "" {
			return nil, fmt.Errorf("Помощник TUN завершился с ошибкой: %s", msg)
		}
		return nil, fmt.Errorf("Помощник TUN завершился до подключения: %w", e)
	case <-ctx.Done():
		_ = listener.Close()
		_ = os.RemoveAll(dir)
		cleanupStage()
		return nil, errors.New("Время ожидания прав администратора истекло")
	}
	_ = listener.Close()

	uid, err := privilegedPeerUID(conn)
	if err != nil || uid != 0 {
		_ = conn.Close()
		_ = os.RemoveAll(dir)
		cleanupStage()
		return nil, errors.New("Помощник TUN не подтвердил права root")
	}

	return handshakePrivilegedConn(ctx, conn, r, output, func() {
		_ = os.RemoveAll(dir)
		cleanupStage()
	})
}

func handshakePrivilegedConn(ctx context.Context, conn *net.UnixConn, r privilegedRequest, output io.Writer, cleanup func()) (Process, error) {
	connected := false
	defer func() {
		if !connected {
			_ = conn.Close()
			if cleanup != nil {
				cleanup()
			}
		}
	}()
	wire := &privilegedWire{conn: conn}
	if err := wire.send(privilegedFrame{Kind: "start", Request: &r}); err != nil {
		return nil, err
	}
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
	case err := <-ready:
		if err != nil {
			return nil, err
		}
	case <-ctx.Done():
		return nil, errors.New("Запуск помощника TUN отменён или превысил время ожидания")
	}
	process := &privilegedProcess{wire: wire, done: make(chan struct{}), cleanup: cleanup}
	connected = true
	go process.read(output)
	return process, nil
}

func (linuxDesktopRunner) StartPrivileged(ctx context.Context, i Installation, c Config, controller, secret string, mixedPort int, output io.Writer) (Process, error) {
	r := privilegedRequest{Installation: i, Config: c, Controller: controller, Secret: secret, MixedPort: mixedPort}
	r.Installation.Path = ""
	if err := r.validate(); err != nil {
		return nil, err
	}
	if !hasLinuxSystemd() {
		return startLinuxSessionViaPkexec(ctx, r, output)
	}
	ok, _ := probePrivilegedDaemon(ctx, linuxHelperSocket, r.Installation)
	if !ok {
		if err := installPrivilegedDaemonViaPrompt(ctx); err != nil {
			return nil, err
		}
		deadline := time.Now().Add(10 * time.Second)
		for {
			if ready, _ := probePrivilegedDaemon(ctx, linuxHelperSocket, r.Installation); ready {
				break
			}
			if time.Now().After(deadline) {
				return nil, errors.New("Служба помощника TUN (systemd) не запустилась вовремя")
			}
			select {
			case <-ctx.Done():
				return nil, errors.New("Время ожидания службы помощника TUN истекло")
			case <-time.After(100 * time.Millisecond):
			}
		}
	}
	conn, err := dialPrivilegedDaemon(ctx, linuxHelperSocket, 5*time.Second)
	if err != nil {
		return nil, err
	}
	return handshakePrivilegedConn(ctx, conn, r, output, nil)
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
	if err := os.MkdirAll(linuxHelperDir, 0755); err != nil {
		return err
	}
	if err := os.Chown(linuxHelperDir, 0, 0); err != nil {
		return err
	}
	if err := os.Chmod(linuxHelperDir, 0755); err != nil {
		return err
	}
	if err := writeRootFile(linuxHelperBin, binData, 0755); err != nil {
		return err
	}
	unit := renderLinuxSystemdUnit(linuxHelperBin, uid)
	if err := writeRootFile(linuxHelperUnit, unit, 0644); err != nil {
		return err
	}
	if out, err := exec.Command("systemctl", "daemon-reload").CombinedOutput(); err != nil {
		return fmt.Errorf("systemctl daemon-reload: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	if out, err := exec.Command("systemctl", "enable", linuxHelperService).CombinedOutput(); err != nil {
		return fmt.Errorf("systemctl enable: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	if out, err := exec.Command("systemctl", "restart", linuxHelperService).CombinedOutput(); err != nil {
		return fmt.Errorf("systemctl restart: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func uninstallPrivilegedDaemon() error {
	clearLinuxTUNDNS()
	_ = exec.Command("systemctl", "disable", "--now", linuxHelperService).Run()
	var errs error
	for _, p := range []string{linuxHelperUnit, linuxHelperBin, linuxHelperSocket} {
		if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
			errs = errors.Join(errs, err)
		}
	}
	_ = exec.Command("systemctl", "daemon-reload").Run()
	return errs
}

func runPrivilegedDaemonMain(allowedUID uint32) error {
	clearLinuxTUNDNS()
	defer clearLinuxTUNDNS()
	if info, err := os.Lstat(linuxHelperSocket); err == nil {
		if info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return errors.New("Недопустимый файл сокета помощника TUN")
		}
		if err := os.Remove(linuxHelperSocket); err != nil {
			return err
		}
	}
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: linuxHelperSocket, Net: "unix"})
	if err != nil {
		return err
	}
	defer func() {
		_ = listener.Close()
		_ = os.Remove(linuxHelperSocket)
	}()
	if err := os.Chmod(linuxHelperSocket, 0666); err != nil {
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
	return servePrivilegedDaemon(ctx, listener, verifyPeer, "/tmp", resolver, commandRunner{})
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
		if len(args) != 2 || os.Geteuid() != 0 {
			return true, errors.New("Помощник TUN требует отдельный root-сеанс")
		}
		socket := args[1]
		dir := filepath.Dir(socket)
		if !filepath.IsAbs(socket) || filepath.Base(socket) != "control.sock" || !strings.HasPrefix(filepath.Base(dir), "yoru-session-") || filepath.Dir(dir) != "/tmp" {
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
		err = runPrivilegedSession(session, conn, *f.Request, "/tmp", resolver, commandRunner{})
		if err != nil {
			_ = (&privilegedWire{conn: conn}).send(privilegedFrame{Kind: "exit", Error: err.Error()})
		}
		return true, err
	}
	return false, nil
}
