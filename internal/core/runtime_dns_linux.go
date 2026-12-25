//go:build linux

package core

import (
	"context"
	"net"
	"os/exec"
	"sort"
	"strings"
	"time"
)

const runtimeDNSWatchEnabled = true

func networkTunnelSignature() string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return ""
	}
	parts := make([]string, 0, 8)
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || !isVPNTunnelInterface(iface.Name) {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			parts = append(parts, iface.Name)
			continue
		}
		addrStrs := make([]string, 0, len(addrs))
		for _, a := range addrs {
			addrStrs = append(addrStrs, a.String())
		}
		sort.Strings(addrStrs)
		parts = append(parts, iface.Name+"="+strings.Join(addrStrs, ","))
	}
	sort.Strings(parts)
	return strings.Join(parts, ";")
}

func findIPBinary() string {
	if p, err := exec.LookPath("ip"); err == nil {
		return p
	}
	for _, candidate := range []string{"/usr/sbin/ip", "/sbin/ip", "/usr/bin/ip", "/bin/ip"} {
		if _, err := exec.LookPath(candidate); err == nil {
			return candidate
		}
	}
	return ""
}

func adaptRuntimeConfig(c Config) Config {
	upInterfaces := map[string]bool{}
	if ifaces, err := net.Interfaces(); err == nil {
		for _, iface := range ifaces {
			if iface.Flags&net.FlagUp != 0 {
				upInterfaces[iface.Name] = true
			}
		}
	}
	ipBin := findIPBinary()
	routeCache := map[string]string{}
	routeIface := func(ip net.IP) string {
		if ipBin == "" {
			return ""
		}
		key := ip.String()
		if cached, ok := routeCache[key]; ok {
			return cached
		}
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		out, err := exec.CommandContext(ctx, ipBin, "route", "get", key).Output()
		if err != nil {
			routeCache[key] = ""
			return ""
		}
		iface := parseLinuxRouteInterface(string(out))
		routeCache[key] = iface
		return iface
	}
	return adaptRuntimeConfigWith(c, func(name string) bool { return upInterfaces[name] }, routeIface)
}
