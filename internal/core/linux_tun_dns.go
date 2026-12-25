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

func isResolvConfUsingSystemdResolved() bool {
	target, err := os.Readlink(linuxResolvConf)
	if err != nil || !strings.Contains(target, "systemd/resolve") {
		return false
	}
	data, err := os.ReadFile(linuxResolvConf)
	if err != nil {
		return false
	}
	return resolvConfUsesLoopbackStub(data)
}

func removeLinuxResolvBackupsLocked() {
	for _, backupPath := range []string{linuxResolvBackup, linuxResolvBackupTmp} {
		_ = os.Remove(backupPath)
	}
}

// syncLinuxResolvConf ensures /etc/resolv.conf sends queries to Yoru's Fake-IP
// DNS whenever /etc/resolv.conf does not point at systemd-resolved's stub
// (e.g. non-systemd distros, Alpine/BusyBox, or when Cisco / OpenConnect's
// vpnc-script overwrote /etc/resolv.conf with static corporate nameservers).
func syncLinuxResolvConf(resolvedActive bool) bool {
	linuxResolvMu.Lock()
	defer linuxResolvMu.Unlock()
	if resolvedActive && isResolvConfUsingSystemdResolved() {
		removeLinuxResolvBackupsLocked()
		return false
	}
	current, err := os.ReadFile(linuxResolvConf)
	if err == nil && bytes.Contains(current, []byte(linuxResolvMarker)) {
		return true
	}
	backupPath := linuxResolvBackupPath()
	if err == nil {
		_ = os.WriteFile(backupPath, current, 0644)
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
// interface. Uses systemd-resolved (resolvectl) when active, and also manages
// /etc/resolv.conf (with automatic backup/restore and a lightweight watcher)
// whenever /etc/resolv.conf bypasses systemd-resolved — such as non-systemd
// distros (Alpine/BusyBox, OpenRC) or corporate VPN scripts (OpenConnect /
// vpnc-script / Cisco AnyConnect) that overwrite /etc/resolv.conf directly.
func attachPrivilegedTUNHooks(ctx context.Context, cfg Config) func() {
	if os.Geteuid() != 0 || !cfg.Settings.TUN || !cfg.DNS.Enabled || !cfg.DNS.Hijack {
		return func() {}
	}
	hookCtx, hookCancel := context.WithCancel(ctx)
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
			if hookCtx.Err() != nil || time.Now().After(deadline) {
				return
			}
			select {
			case <-hookCtx.Done():
				return
			case <-time.After(50 * time.Millisecond):
			}
		}
		if hookCtx.Err() != nil {
			return
		}
		bin := resolvectlBin()
		resolvedActive := isSystemdResolvedActive(bin)
		if resolvedActive {
			runResolvectl(bin, "dns", iface, linuxFakeIPNameserver)
			runResolvectl(bin, linuxResolvedDomainArgs(iface, cfg)...)
			runResolvectl(bin, "default-route", iface, "true")
			runResolvectl(bin, "flush-caches")
			mu.Lock()
			resolvedBin = bin
			resolvedIface = iface
			mu.Unlock()
		}
		if syncLinuxResolvConf(resolvedActive) {
			mu.Lock()
			usedResolvConf = true
			mu.Unlock()
		}
		ticker := time.NewTicker(1 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-hookCtx.Done():
				return
			case <-ticker.C:
				if syncLinuxResolvConf(resolvedActive) {
					mu.Lock()
					usedResolvConf = true
					mu.Unlock()
				}
			}
		}
	}()
	return func() {
		hookCancel()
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
