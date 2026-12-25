package core

import (
	"net"
	"net/url"
	"strings"
)

func isVPNTunnelInterface(name string) bool {
	for _, prefix := range []string{"utun", "tun", "cscotun", "wg", "ipsec", "ppp", "tailscale"} {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	return false
}

// parseLinuxRouteInterface extracts the device name from `ip route get <ip>`
// (compatible with both iproute2 and BusyBox ip).
func parseLinuxRouteInterface(output string) string {
	fields := strings.Fields(output)
	for i := 0; i+1 < len(fields); i++ {
		if fields[i] == "dev" {
			return fields[i+1]
		}
	}
	return ""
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

func resolverExclusionCIDR(entry string) string {
	base, _, _ := strings.Cut(entry, "#")
	ip := resolverHostIP(base)
	if ip == nil || ip.IsLoopback() {
		return ""
	}
	mask := "/32"
	if ip.To4() == nil {
		mask = "/128"
	}
	return ip.String() + mask
}

func adaptResolverEntry(entry string, bypassTUN bool, ifaceExists func(string) bool, routeIface func(net.IP) string) (string, bool) {
	base, iface, tagged := strings.Cut(entry, "#")
	ip := resolverHostIP(base)
	if tagged {
		if ifaceExists != nil && ifaceExists(iface) {
			return entry, true
		}
		if ip != nil && !ip.IsLoopback() && routeIface != nil {
			if actual := routeIface(ip); isVPNTunnelInterface(actual) {
				return base + "#" + actual, true
			}
		}
		// A private corporate DNS pinned to a missing VPN interface (such as a
		// Windows "#Ethernet 2" or a disconnected Cisco "#utunN") is unreachable
		// over the default physical interface and would stall matching domains
		// with 5s UDP timeouts until the tunnel comes up.
		if ip != nil && ip.IsPrivate() {
			return "", false
		}
		// Avoid failing Mihomo validation or DNS queries on a nonexistent
		// interface name for public resolvers.
		return base, true
	}
	if bypassTUN && ip != nil && !ip.IsLoopback() && routeIface != nil {
		if actual := routeIface(ip); isVPNTunnelInterface(actual) {
			return base + "#" + actual, true
		}
	}
	return entry, true
}

func needsRuntimeDNSAdaptation(c Config) bool {
	for _, s := range c.Sets {
		if !s.Enabled || len(s.Resolvers) == 0 {
			continue
		}
		if s.BypassTUN {
			return true
		}
		for _, r := range s.Resolvers {
			if strings.Contains(r, "#") {
				return true
			}
		}
	}
	for _, p := range c.DNS.Policies {
		if strings.Contains(p.Server, "#") {
			return true
		}
	}
	return false
}

// adaptRuntimeConfigWith adapts interface-pinned corporate DNS resolvers for
// the current host without mutating the saved configuration on disk.
func adaptRuntimeConfigWith(c Config, ifaceExists func(string) bool, routeIface func(net.IP) string) Config {
	out := c
	out.Settings.RouteExclusions = append([]string{}, c.Settings.RouteExclusions...)
	if len(c.Sets) > 0 {
		out.Sets = make([]RouteSet, len(c.Sets))
		for i, s := range c.Sets {
			out.Sets[i] = s
			if !s.Enabled || len(s.Resolvers) == 0 {
				continue
			}
			resolvers := make([]string, 0, len(s.Resolvers))
			for _, r := range s.Resolvers {
				adapted, keep := adaptResolverEntry(r, s.BypassTUN, ifaceExists, routeIface)
				if keep {
					resolvers = append(resolvers, adapted)
					continue
				}
				// Preserve TUN route exclusions even while the corporate VPN is
				// disconnected so live DNS reloads keep the TUN section identical.
				if s.BypassTUN {
					if cidr := resolverExclusionCIDR(r); cidr != "" {
						out.Settings.RouteExclusions = appendUnique(out.Settings.RouteExclusions, cidr)
					}
				}
			}
			out.Sets[i].Resolvers = resolvers
		}
	}
	if len(c.DNS.Policies) > 0 {
		policies := make([]Policy, 0, len(c.DNS.Policies))
		for _, p := range c.DNS.Policies {
			if adapted, keep := adaptResolverEntry(p.Server, false, ifaceExists, routeIface); keep {
				p.Server = adapted
				policies = append(policies, p)
			}
		}
		out.DNS.Policies = policies
	}
	return out
}
