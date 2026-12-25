package core

import (
	"reflect"
	"strings"
	"testing"
)

func TestProxyMatchDomainsAndScutilScript(t *testing.T) {
	c := DefaultConfig()
	c.Sets = []RouteSet{
		{
			ID:      "cisco",
			Name:    "Работа · Cisco",
			Enabled: true,
			Domains: []string{"+.mtt.ru", "+.exolve.ru"},
			Action:  "DIRECT",
		},
		{
			ID:      "vpn-sites",
			Name:    "Сайты · VPN",
			Enabled: true,
			Domains: []string{"+.opencode.ai", "+.openai.com", "chatgpt.com", "+.OpenAI.com"},
			Action:  "PROXY",
		},
		{
			ID:      "disabled-vpn",
			Name:    "Off",
			Enabled: false,
			Domains: []string{"+.ignored.example"},
			Action:  "PROXY",
		},
	}
	c.Rules = []Rule{
		{ID: "gh", Type: "DOMAIN-SUFFIX", Value: "github.com", Action: "PROXY"},
		{ID: "ru", Type: "DOMAIN-SUFFIX", Value: "vk.com", Action: "DIRECT"},
	}
	c.RouteOrder = []RouteRef{
		{Kind: "set", ID: "cisco"},
		{Kind: "set", ID: "vpn-sites"},
		{Kind: "set", ID: "disabled-vpn"},
		{Kind: "rule", ID: "gh"},
		{Kind: "rule", ID: "ru"},
	}

	got := proxyMatchDomains(c)
	want := []string{"opencode.ai", "openai.com", "chatgpt.com", "github.com"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("proxyMatchDomains: got %v, want %v", got, want)
	}

	script := renderMacTUNDNSScript(c)
	for _, needle := range []string{
		"d.add ServerAddresses * 198.18.0.2\n",
		"d.add SearchOrder # 1\n",
		`d.add SupplementalMatchDomains * "" opencode.ai openai.com chatgpt.com github.com` + "\n",
		"set State:/Network/Service/00-local.yoru.tun/DNS\n",
	} {
		if !strings.Contains(script, needle) {
			t.Fatalf("script missing %q:\n%s", needle, script)
		}
	}
}
