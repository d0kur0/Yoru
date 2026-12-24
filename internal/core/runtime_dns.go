package core

import (
	"net"
	"net/url"
	"strings"
)

func isVPNTunnelInterface(name string) bool {
	return strings.HasPrefix(name, "utun") || strings.HasPrefix(name, "ipsec") || strings.HasPrefix(name, "ppp")
}

func resolverHostIP(base string) net.IP {
	if ip := net.ParseIP(base); ip != nil {
		return ip
	}
	if h, _, err := net.SplitHostPort(base); err == nil {
		if ip := net.ParseIP(h); ip != nil {
			return ip
		}
	}
	if u, err := url.Parse(base); err == nil && u.Hostname() != "" {
		return net.ParseIP(u.Hostname())
	}
	return nil
}

func adaptResolverEntry(entry string, bypassTUN bool, ifaceExists func(string) bool, routeIface func(net.IP) string) string {
	base, iface, tagged := strings.Cut(entry, "#")
	ip := resolverHostIP(base)
	if tagged {
		if ifaceExists != nil && ifaceExists(iface) {
			return entry
		}
		if ip != nil && !ip.IsLoopback() && routeIface != nil {
			if actual := routeIface(ip); isVPNTunnelInterface(actual) {
				return base + "#" + actual
			}
		}
		// Avoid failing Mihomo validation or DNS queries on a nonexistent
		// interface name (e.g. a Windows "#Ethernet 2" suffix imported on macOS).
		return base
	}
	if bypassTUN && ip != nil && !ip.IsLoopback() && routeIface != nil {
		if actual := routeIface(ip); isVPNTunnelInterface(actual) {
			return base + "#" + actual
		}
	}
	return entry
}

// adaptRuntimeConfigWith adapts interface-pinned corporate DNS resolvers for
// the current host without mutating the saved configuration on disk.
func adaptRuntimeConfigWith(c Config, ifaceExists func(string) bool, routeIface func(net.IP) string) Config {
	out := c
	if len(c.Sets) > 0 {
		out.Sets = make([]RouteSet, len(c.Sets))
		for i, s := range c.Sets {
			out.Sets[i] = s
			if !s.Enabled || len(s.Resolvers) == 0 {
				continue
			}
			resolvers := make([]string, len(s.Resolvers))
			for j, r := range s.Resolvers {
				resolvers[j] = adaptResolverEntry(r, s.BypassTUN, ifaceExists, routeIface)
			}
			out.Sets[i].Resolvers = resolvers
		}
	}
	if len(c.DNS.Policies) > 0 {
		out.DNS.Policies = make([]Policy, len(c.DNS.Policies))
		for i, p := range c.DNS.Policies {
			p.Server = adaptResolverEntry(p.Server, false, ifaceExists, routeIface)
			out.DNS.Policies[i] = p
		}
	}
	return out
}
