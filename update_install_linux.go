//go:build linux

package main

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// launchAppInstaller reveals the downloaded AppImage (or its directory) using
// xdg-open so the user can replace their Linux binary safely.
func launchAppInstaller(path string) error {
	if !strings.EqualFold(filepath.Ext(path), ".appimage") {
		return errors.New("Linux update must be an .AppImage file")
	}
	target, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	info, err := os.Stat(target)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errors.New("update file is not a regular file")
	}
	_ = os.Chmod(target, 0755)
	return exec.Command("xdg-open", filepath.Dir(target)).Start()
}
