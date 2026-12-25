//go:build !darwin && !linux

package core

const runtimeDNSWatchEnabled = false

func networkTunnelSignature() string { return "" }

func adaptRuntimeConfig(c Config) Config { return c }
