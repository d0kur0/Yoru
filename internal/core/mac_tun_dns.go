package core

import "strings"

const (
	macTUNDNSKey       = "State:/Network/Service/00-local.yoru.tun/DNS"
	legacyMacTUNDNSKey = "State:/Network/Service/local.yoru.tun/DNS"
	maxMacMatchDomains = 256
)

func isSafeDNSDomain(d string) bool {
	if len(d) == 0 || len(d) > 253 || strings.HasPrefix(d, ".") || strings.HasSuffix(d, ".") || strings.Contains(d, "..") {
		return false
	}
	for _, r := range d {
		if !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '.' || r == '-') {
			return false
		}
	}
	return strings.Contains(d, ".")
}

// proxyMatchDomains extracts unique PROXY domains from the active config so
// macOS mDNSResponder routes them directly to Mihomo's Fake-IP DNS ahead of
// Cisco AnyConnect's catch-all supplemental resolver, regardless of connect order.
func proxyMatchDomains(cfg Config) []string {
	expanded := cfg.expanded()
	seen := map[string]bool{}
	domains := make([]string, 0, 32)
	for _, r := range expanded.Rules {
		if r.Action != "PROXY" {
			continue
		}
		if r.Type != "DOMAIN" && r.Type != "DOMAIN-SUFFIX" {
			continue
		}
		d := strings.ToLower(strings.TrimSpace(r.Value))
		d = strings.TrimPrefix(d, "+.")
		d = strings.TrimPrefix(d, ".")
		if !isSafeDNSDomain(d) || seen[d] {
			continue
		}
		seen[d] = true
		domains = append(domains, d)
		if len(domains) >= maxMacMatchDomains {
			break
		}
	}
	return domains
}

func renderMacTUNDNSScript(cfg Config) string {
	domains := proxyMatchDomains(cfg)
	var b strings.Builder
	b.WriteString("d.init\n")
	b.WriteString("d.add ServerAddresses * 198.18.0.2\n")
	b.WriteString("d.add SearchOrder # 1\n")
	b.WriteString(`d.add SupplementalMatchDomains * ""`)
	for _, d := range domains {
		b.WriteByte(' ')
		b.WriteString(d)
	}
	b.WriteString("\nset ")
	b.WriteString(macTUNDNSKey)
	b.WriteString("\n")
	return b.String()
}
