//go:build darwin

package core

import (
	"context"
	"net"
	"os/exec"
	"strings"
	"time"
)

func parseDarwinRouteInterface(output string) string {
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if rest, ok := strings.CutPrefix(line, "interface:"); ok {
			return strings.TrimSpace(rest)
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
	routeCache := map[string]string{}
	routeIface := func(ip net.IP) string {
		key := ip.String()
		if cached, ok := routeCache[key]; ok {
			return cached
		}
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		args := []string{"-n", "get"}
		if ip.To4() == nil {
			args = append(args, "-inet6")
		}
		args = append(args, key)
		out, err := exec.CommandContext(ctx, "/sbin/route", args...).Output()
		if err != nil {
			routeCache[key] = ""
			return ""
		}
		iface := parseDarwinRouteInterface(string(out))
		routeCache[key] = iface
		return iface
	}
	return adaptRuntimeConfigWith(c, func(name string) bool { return upInterfaces[name] }, routeIface)
}
