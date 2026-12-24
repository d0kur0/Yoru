//go:build !darwin

package core

func adaptRuntimeConfig(c Config) Config { return c }
