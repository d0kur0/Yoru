//go:build !darwin

package core

import "context"

func clearMacTUNDNS() {}

func attachPrivilegedTUNHooks(context.Context, Config) func() { return func() {} }
