//go:build linux

package core

import (
	"bytes"
	"context"
	"net"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
)

const (
	linuxResolvConf       = "/etc/resolv.conf"
	linuxResolvBackup     = "/run/yoru-resolv.conf.bak"
	linuxResolvBackupTmp  = "/tmp/yoru-resolv.conf.bak"
	linuxResolvMarker     = "# Managed by Yoru TUN"
	linuxFakeIPNameserver = "198.18.0.2"
)

var linuxResolvMu sync.Mutex

func findFakeIPInterfaceName() string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return ""
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			if strings.HasPrefix(a.String(), "198.18.") {
				return iface.Name
			}
		}
	}
	return ""
}

func resolvectlBin() string {
	if p, err := exec.LookPath("resolvectl"); err == nil {
		return p
	}
	for _, candidate := range []string{"/usr/bin/resolvectl", "/bin/resolvectl"} {
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	return ""
}

func isSystemdResolvedActive(bin string) bool {
	if bin == "" {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	return exec.CommandContext(ctx, bin, "status").Run() == nil
}

func runResolvectl(bin string, args ...string) {
	if bin == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = exec.CommandContext(ctx, bin, args...).Run()
}

func linuxResolvBackupPath() string {
	if info, err := os.Stat("/run"); err == nil && info.IsDir() {
		return linuxResolvBackup
	}
	return linuxResolvBackupTmp
}

func applyLinuxResolvConfFallback() bool {
	linuxResolvMu.Lock()
	defer linuxResolvMu.Unlock()
	if target, err := os.Readlink(linuxResolvConf); err == nil && strings.Contains(target, "systemd/resolve") {
		return false
	}
	backupPath := linuxResolvBackupPath()
	current, err := os.ReadFile(linuxResolvConf)
	if err == nil && !bytes.Contains(current, []byte(linuxResolvMarker)) {
		if _, statErr := os.Stat(backupPath); os.IsNotExist(statErr) {
			_ = os.WriteFile(backupPath, current, 0644)
		}
	}
	content := linuxResolvMarker + "\nnameserver " + linuxFakeIPNameserver + "\n"
	return os.WriteFile(linuxResolvConf, []byte(content), 0644) == nil
}

func clearLinuxTUNDNS() {
	if os.Geteuid() != 0 {
		return
	}
	linuxResolvMu.Lock()
	defer linuxResolvMu.Unlock()
	for _, backupPath := range []string{linuxResolvBackup, linuxResolvBackupTmp} {
		orig, err := os.ReadFile(backupPath)
		if err != nil {
			continue
		}
		if cur, err := os.ReadFile(linuxResolvConf); err == nil && bytes.Contains(cur, []byte(linuxResolvMarker)) {
			_ = os.WriteFile(linuxResolvConf, orig, 0644)
		}
		_ = os.Remove(backupPath)
	}
}

// attachPrivilegedTUNHooks configures Linux DNS for Mihomo's TUN Fake-IP
// interface. Uses systemd-resolved (resolvectl) when active, and safely falls
// back to /etc/resolv.conf with automatic backup/restore on non-systemd
// distributions (Arch without resolved, Alpine/BusyBox, OpenRC, etc.).
func attachPrivilegedTUNHooks(ctx context.Context, cfg Config) func() {
	if os.Geteuid() != 0 || !cfg.Settings.TUN || !cfg.DNS.Enabled || !cfg.DNS.Hijack {
		return func() {}
	}
	done := make(chan struct{})
	var (
		mu             sync.Mutex
		resolvedBin    string
		resolvedIface  string
		usedResolvConf bool
	)
	go func() {
		defer close(done)
		deadline := time.Now().Add(5 * time.Second)
		iface := ""
		for iface == "" {
			iface = findFakeIPInterfaceName()
			if iface != "" {
				break
			}
			if ctx.Err() != nil || time.Now().After(deadline) {
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(50 * time.Millisecond):
			}
		}
		if ctx.Err() != nil {
			return
		}
		bin := resolvectlBin()
		if isSystemdResolvedActive(bin) {
			runResolvectl(bin, "dns", iface, linuxFakeIPNameserver)
			runResolvectl(bin, linuxResolvedDomainArgs(iface, cfg)...)
			runResolvectl(bin, "default-route", iface, "true")
			runResolvectl(bin, "flush-caches")
			mu.Lock()
			resolvedBin = bin
			resolvedIface = iface
			mu.Unlock()
			return
		}
		if applyLinuxResolvConfFallback() {
			mu.Lock()
			usedResolvConf = true
			mu.Unlock()
		}
	}()
	return func() {
		<-done
		mu.Lock()
		bin, iface, resolv := resolvedBin, resolvedIface, usedResolvConf
		mu.Unlock()
		if bin != "" && iface != "" {
			runResolvectl(bin, "revert", iface)
			runResolvectl(bin, "flush-caches")
		}
		if resolv {
			clearLinuxTUNDNS()
		}
	}
}
