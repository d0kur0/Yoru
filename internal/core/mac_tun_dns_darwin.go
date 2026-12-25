//go:build darwin

package core

import (
	"context"
	"net"
	"os"
	"os/exec"
	"strings"
	"time"
)

func hasFakeIPInterface() bool {
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return false
	}
	for _, a := range addrs {
		if strings.HasPrefix(a.String(), "198.18.") {
			return true
		}
	}
	return false
}

func runScutilScript(script string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/sbin/scutil")
	cmd.Stdin = strings.NewReader(script)
	return cmd.Run()
}

func flushMacDNSCache() {
	if os.Geteuid() != 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = exec.CommandContext(ctx, "/usr/bin/dscacheutil", "-flushcache").Run()
	_ = exec.CommandContext(ctx, "/usr/bin/killall", "-HUP", "mDNSResponder").Run()
}

func clearMacTUNDNS() {
	if os.Geteuid() != 0 {
		return
	}
	_ = runScutilScript("remove " + macTUNDNSKey + "\nremove " + legacyMacTUNDNSKey + "\n")
	flushMacDNSCache()
}

// attachPrivilegedTUNHooks registers a high-priority macOS DynamicStore DNS
// entry (SearchOrder 1 + explicit SupplementalMatchDomains for PROXY domains)
// pointing at Mihomo's TUN DNS (198.18.0.2) so system DNS queries go through
// Mihomo Fake-IP instead of being hijacked by Cisco AnyConnect, regardless of
// connect order. Removed automatically when the TUN session ends.
func attachPrivilegedTUNHooks(ctx context.Context, cfg Config) func() {
	if os.Geteuid() != 0 || !cfg.Settings.TUN || !cfg.DNS.Enabled || !cfg.DNS.Hijack {
		return func() {}
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		deadline := time.Now().Add(5 * time.Second)
		for !hasFakeIPInterface() {
			if ctx.Err() != nil || time.Now().After(deadline) {
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(50 * time.Millisecond):
			}
		}
		if ctx.Err() != nil {
			return
		}
		_ = runScutilScript("remove " + legacyMacTUNDNSKey + "\n" + renderMacTUNDNSScript(cfg))
		flushMacDNSCache()
	}()
	return func() {
		<-done
		clearMacTUNDNS()
	}
}
