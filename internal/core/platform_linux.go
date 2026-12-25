//go:build linux

package core

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type desktopPlatform struct{}

func init() {
	// Ubuntu 24.04+ restricts unprivileged user namespaces via AppArmor
	// (kernel.apparmor_restrict_unprivileged_userns=1), causing WebKitGTK 6.0's
	// bwrap sandbox helper to abort with SIGTRAP for local/deb/AppImage builds.
	// Yoru only renders embedded local UI assets.
	if os.Getenv("WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS") == "" {
		if data, err := os.ReadFile("/proc/sys/kernel/apparmor_restrict_unprivileged_userns"); err == nil && strings.TrimSpace(string(data)) == "1" {
			_ = os.Setenv("WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS", "1")
		}
	}
}

func newPlatform(string) Platform { return &desktopPlatform{} }

// parseCapEffHasNetAdmin checks bit 12 (CAP_NET_ADMIN) in /proc/self/status.
func parseCapEffHasNetAdmin(statusText string) bool {
	const capNetAdminBit = 12
	for _, line := range strings.Split(statusText, "\n") {
		if !strings.HasPrefix(line, "CapEff:") {
			continue
		}
		hexVal := strings.TrimSpace(strings.TrimPrefix(line, "CapEff:"))
		mask, err := strconv.ParseUint(hexVal, 16, 64)
		if err != nil {
			return false
		}
		return (mask & (1 << capNetAdminBit)) != 0
	}
	return false
}

func (*desktopPlatform) IsElevated() bool {
	if os.Geteuid() == 0 {
		return true
	}
	data, err := os.ReadFile("/proc/self/status")
	if err != nil {
		return false
	}
	return parseCapEffHasNetAdmin(string(data))
}

func linuxAutostartPath() (string, error) {
	base := os.Getenv("XDG_CONFIG_HOME")
	if base == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		base = filepath.Join(home, ".config")
	}
	return filepath.Join(base, "autostart", "yoru.desktop"), nil
}

func (*desktopPlatform) Autostart(enabled, minimized, _ bool) error {
	path, err := linuxAutostartPath()
	if err != nil {
		return err
	}
	if !enabled {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	// If running from an AppImage, prefer the stable APPIMAGE path over the
	// ephemeral /tmp/.mount_* path.
	if appImage := strings.TrimSpace(os.Getenv("APPIMAGE")); appImage != "" && filepath.IsAbs(appImage) {
		exe = appImage
	}
	execLine := `"` + strings.ReplaceAll(strings.ReplaceAll(exe, `\`, `\\`), `"`, `\"`) + `"`
	if minimized {
		execLine += " --minimized"
	}
	content := strings.Join([]string{
		"[Desktop Entry]",
		"Type=Application",
		"Name=Yoru",
		"Comment=Yoru VPN client",
		"Exec=" + execLine,
		"Icon=Yoru",
		"Terminal=false",
		"Categories=Network;",
		"X-GNOME-Autostart-enabled=true",
		"",
	}, "\n")
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return err
	}
	return atomicWrite(path, []byte(content), 0644)
}

func (*desktopPlatform) Proxy(int) (func() error, error) {
	return nil, errors.New("На Linux используйте TUN-режим (системный прокси не требуется)")
}

func (*desktopPlatform) RecoverProxy() error { return nil }
