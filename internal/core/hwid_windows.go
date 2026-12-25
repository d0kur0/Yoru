//go:build windows

package core

import (
	"fmt"
	"runtime"
	"strings"

	"golang.org/x/sys/windows/registry"
)

func readPlatformDeviceInfo() deviceInfo {
	info := deviceInfo{
		OS:    "Windows",
		Ver:   runtime.GOARCH,
		Model: "PC-" + runtime.GOARCH,
	}
	if k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Cryptography`, registry.QUERY_VALUE); err == nil {
		if guid, _, err := k.GetStringValue("MachineGuid"); err == nil {
			info.RawID = strings.TrimSpace(guid)
		}
		_ = k.Close()
	}
	if k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows NT\CurrentVersion`, registry.QUERY_VALUE); err == nil {
		major, _, errMaj := k.GetIntegerValue("CurrentMajorVersionNumber")
		minor, _, errMin := k.GetIntegerValue("CurrentMinorVersionNumber")
		build, _, errBuild := k.GetStringValue("CurrentBuildNumber")
		if errMaj == nil && errMin == nil && errBuild == nil && build != "" {
			info.Ver = fmt.Sprintf("%d.%d.%s", major, minor, strings.TrimSpace(build))
		} else if ver, _, err := k.GetStringValue("DisplayVersion"); err == nil && ver != "" {
			info.Ver = strings.TrimSpace(ver)
		}
		_ = k.Close()
	}
	if k, err := registry.OpenKey(registry.LOCAL_MACHINE, `HARDWARE\DESCRIPTION\System\BIOS`, registry.QUERY_VALUE); err == nil {
		if prod, _, err := k.GetStringValue("SystemProductName"); err == nil && strings.TrimSpace(prod) != "" {
			info.Model = strings.TrimSpace(prod)
		}
		_ = k.Close()
	}
	return info
}
