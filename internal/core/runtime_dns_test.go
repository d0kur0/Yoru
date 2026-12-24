package core

import (
	"net"
	"reflect"
	"testing"
)

func TestAdaptRuntimeConfigMapsMissingCiscoInterfaceToActiveUtun(t *testing.T) {
	c := DefaultConfig()
	c.Sets = []RouteSet{{
		ID:        "cisco",
		Name:      "Работа · Cisco",
		Enabled:   true,
		Domains:   []string{"+.mtt.ru"},
		Resolvers: []string{"192.168.59.13#Ethernet 2", "192.168.59.14#Ethernet 2"},
		Action:    "DIRECT",
		RealIP:    true,
		BypassTUN: true,
	}}
	c.RouteOrder = []RouteRef{{"set", "cisco"}}

	got := adaptRuntimeConfigWith(c,
		func(name string) bool { return name == "en0" || name == "utun5" },
		func(ip net.IP) string {
			if ip.String() == "192.168.59.13" || ip.String() == "192.168.59.14" {
				return "utun5"
			}
			return "en0"
		},
	)
	want := []string{"192.168.59.13#utun5", "192.168.59.14#utun5"}
	if !reflect.DeepEqual(got.Sets[0].Resolvers, want) {
		t.Fatalf("got %v, want %v", got.Sets[0].Resolvers, want)
	}
	// Original saved config must not be mutated.
	if c.Sets[0].Resolvers[0] != "192.168.59.13#Ethernet 2" {
		t.Fatalf("original config mutated: %v", c.Sets[0].Resolvers)
	}
}

func TestAdaptRuntimeConfigStripsMissingInterfaceWhenCiscoDisconnected(t *testing.T) {
	c := DefaultConfig()
	c.Sets = []RouteSet{{
		ID:        "cisco",
		Name:      "Работа · Cisco",
		Enabled:   true,
		Domains:   []string{"+.mtt.ru"},
		Resolvers: []string{"192.168.59.13#Ethernet 2"},
		Action:    "DIRECT",
		RealIP:    true,
		BypassTUN: true,
	}}
	got := adaptRuntimeConfigWith(c,
		func(name string) bool { return name == "en0" },
		func(net.IP) string { return "en0" },
	)
	want := []string{"192.168.59.13"}
	if !reflect.DeepEqual(got.Sets[0].Resolvers, want) {
		t.Fatalf("got %v, want %v", got.Sets[0].Resolvers, want)
	}
}

func TestAdaptRuntimeConfigKeepsExistingInterfaceAndPinsUntaggedBypassDNS(t *testing.T) {
	c := DefaultConfig()
	c.Sets = []RouteSet{{
		ID:        "cisco",
		Name:      "Работа · Cisco",
		Enabled:   true,
		Domains:   []string{"+.mtt.ru"},
		Resolvers: []string{"192.168.59.13#utun4", "192.168.59.14"},
		Action:    "DIRECT",
		RealIP:    true,
		BypassTUN: true,
	}}
	got := adaptRuntimeConfigWith(c,
		func(name string) bool { return name == "utun4" || name == "utun6" },
		func(net.IP) string { return "utun6" },
	)
	want := []string{"192.168.59.13#utun4", "192.168.59.14#utun6"}
	if !reflect.DeepEqual(got.Sets[0].Resolvers, want) {
		t.Fatalf("got %v, want %v", got.Sets[0].Resolvers, want)
	}
}
