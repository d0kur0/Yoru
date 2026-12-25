//go:build !darwin && !linux

package core

import "context"

func clearMacTUNDNS() {}

func attachPrivilegedTUNHooks(context.Context, Config) func() { return func() {} }
