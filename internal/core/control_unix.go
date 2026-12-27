//go:build !windows

package core

import (
	"errors"
	"os"
	"syscall"
)

func lockControl(f *os.File) error {
	return syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
}
func controlBusy(err error) bool { return errors.Is(err, syscall.EWOULDBLOCK) }
func ControlAlive(pid int) bool  { return pid > 0 && !errors.Is(syscall.Kill(pid, 0), syscall.ESRCH) }
