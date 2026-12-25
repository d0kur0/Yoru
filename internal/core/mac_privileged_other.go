//go:build !darwin && !linux

package core

import "errors"

func NewDesktopRunner() Runner { return commandRunner{} }
func HandlePrivilegedCore(args []string) (bool, error) {
	if len(args) > 0 && isPrivilegedFlag(args[0]) {
		return true, errors.New("Помощник TUN поддерживается только на macOS и Linux")
	}
	return false, nil
}
