//go:build darwin

package core

import (
	"context"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

func runShortCommand(name string, args ...string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, name, args...).Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func parseIOPlatformUUID(output string) string {
	for _, line := range strings.Split(output, "\n") {
		if !strings.Contains(line, "IOPlatformUUID") {
			continue
		}
		_, right, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		val := strings.Trim(strings.TrimSpace(right), `"`)
		if val != "" {
			return val
		}
	}
	return ""
}

func readPlatformDeviceInfo() deviceInfo {
	ioregOut := runShortCommand("/usr/sbin/ioreg", "-rd1", "-c", "IOPlatformExpertDevice")
	ver := runShortCommand("/usr/bin/sw_vers", "-productVersion")
	model := runShortCommand("/usr/sbin/sysctl", "-n", "hw.model")
	if model == "" {
		model = "Mac-" + runtime.GOARCH
	}
	return deviceInfo{
		RawID: parseIOPlatformUUID(ioregOut),
		OS:    "macOS",
		Ver:   ver,
		Model: model,
	}
}
