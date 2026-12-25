//go:build !darwin && !windows

package core

import (
	"os"
	"runtime"
	"strings"
)

func readPlatformDeviceInfo() deviceInfo {
	var raw string
	for _, path := range []string{"/etc/machine-id", "/var/lib/dbus/machine-id"} {
		if b, err := os.ReadFile(path); err == nil {
			if v := strings.TrimSpace(string(b)); v != "" {
				raw = v
				break
			}
		}
	}
	osName := runtime.GOOS
	if osName == "linux" {
		osName = "Linux"
	}
	return deviceInfo{
		RawID: raw,
		OS:    osName,
		Ver:   runtime.GOARCH,
		Model: runtime.GOARCH,
	}
}
