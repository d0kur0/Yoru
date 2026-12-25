//go:build !darwin

package core

const runtimeDNSWatchEnabled = false

func networkTunnelSignature() string { return "" }

func adaptRuntimeConfig(c Config) Config { return c }
