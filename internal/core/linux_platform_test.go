package core

import (
	"strings"
	"testing"
)

func TestParseLinuxRouteInterface(t *testing.T) {
	cases := []struct {
		out  string
		want string
	}{
		{"192.168.59.13 dev cscotun0 src 192.168.254.10 uid 0 \n    cache ", "cscotun0"},
		{"192.168.59.13 via 192.168.1.1 dev eth0 src 192.168.1.25", "eth0"},
		{"10.20.0.53 dev tun0 src 10.20.0.2", "tun0"}, // BusyBox ip output
		{"", ""},
	}
	for _, tc := range cases {
		if got := parseLinuxRouteInterface(tc.out); got != tc.want {
			t.Fatalf("parseLinuxRouteInterface(%q) = %q, want %q", tc.out, got, tc.want)
		}
	}
}

func TestIsVPNTunnelInterfaceIncludesLinux(t *testing.T) {
	for _, name := range []string{"utun5", "tun0", "cscotun0", "wg0", "tailscale0", "ppp0", "ipsec0"} {
		if !isVPNTunnelInterface(name) {
			t.Fatalf("expected %q to be recognized as VPN tunnel interface", name)
		}
	}
	for _, name := range []string{"eth0", "en0", "wlan0", "wlp2s0", "lo", "docker0"} {
		if isVPNTunnelInterface(name) {
			t.Fatalf("did not expect %q to be recognized as VPN tunnel interface", name)
		}
	}
}

func TestRenderLinuxSystemdUnit(t *testing.T) {
	unit := string(renderLinuxSystemdUnit("/usr/local/lib/yoru/yoru-helper", 1000))
	for _, want := range []string{
		`ExecStart="/usr/local/lib/yoru/yoru-helper" --privileged-core-daemon --uid 1000`,
		"Restart=always",
		"WantedBy=multi-user.target",
	} {
		if !strings.Contains(unit, want) {
			t.Fatalf("systemd unit missing %q:\n%s", want, unit)
		}
	}
}

func TestLinuxResolvedDomainArgsIncludesProxyDomains(t *testing.T) {
	c := DefaultConfig()
	c.Sets = []RouteSet{
		{ID: "ai", Name: "AI", Enabled: true, Action: "PROXY", Domains: []string{"+.openai.com", "chatgpt.com"}},
		{ID: "corp", Name: "Corp", Enabled: true, Action: "DIRECT", Domains: []string{"+.mtt.ru"}},
	}
	c.RouteOrder = []RouteRef{{"set", "ai"}, {"set", "corp"}}
	got := linuxResolvedDomainArgs("Meta", c)
	wantPrefix := []string{"domain", "Meta", "~.", "~openai.com", "~chatgpt.com"}
	if len(got) != len(wantPrefix) {
		t.Fatalf("got %v, want %v", got, wantPrefix)
	}
	for i := range wantPrefix {
		if got[i] != wantPrefix[i] {
			t.Fatalf("got[%d] = %q, want %q", i, got[i], wantPrefix[i])
		}
	}
}

func TestResolvConfUsesLoopbackStub(t *testing.T) {
	cases := []struct {
		name string
		data string
		want bool
	}{
		{"systemd-stub", "# generated\nnameserver 127.0.0.53\noptions edns0 trust-ad\nsearch lan\n", true},
		{"vpnc-corporate", "#@VPNC_GENERATED@\nnameserver 192.168.59.13\nnameserver 192.168.59.14\nsearch office.msk.mtt\n", false},
		{"mixed-stub-and-corp", "nameserver 127.0.0.53\nnameserver 192.168.59.13\n", false},
		{"yoru-managed", "# Managed by Yoru TUN\nnameserver 198.18.0.2\n", false},
		{"empty", "# comment only\n", false},
	}
	for _, tc := range cases {
		if got := resolvConfUsesLoopbackStub([]byte(tc.data)); got != tc.want {
			t.Fatalf("%s: resolvConfUsesLoopbackStub = %v, want %v", tc.name, got, tc.want)
		}
	}
}
