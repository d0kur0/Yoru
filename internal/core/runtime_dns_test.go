package core

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gopkg.in/yaml.v3"
)

func TestAdaptRuntimeConfigMapsMissingCiscoInterfaceToActiveUtun(t *testing.T) {
	c := DefaultConfig()
	c.Sets = []RouteSet{{
		ID:        "cisco",
		Name:      "Работа · Cisco",
		Enabled:   true,
		Domains:   []string{"+.mtt.ru", "+.exolve.ru"},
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

func TestAdaptRuntimeConfigSkipsUnavailablePrivateCiscoDNSAndPreservesTUN(t *testing.T) {
	c := DefaultConfig()
	c.Sets = []RouteSet{{
		ID:        "cisco",
		Name:      "Работа · Cisco",
		Enabled:   true,
		Domains:   []string{"+.mtt.ru", "+.exolve.ru"},
		Resolvers: []string{"192.168.59.13#Ethernet 2", "192.168.59.14#Ethernet 2"},
		Action:    "DIRECT",
		RealIP:    true,
		BypassTUN: true,
	}}
	c.RouteOrder = []RouteRef{{"set", "cisco"}}

	disconnected := adaptRuntimeConfigWith(c,
		func(name string) bool { return name == "en0" },
		func(net.IP) string { return "en0" },
	)
	if len(disconnected.Sets[0].Resolvers) != 0 {
		t.Fatalf("expected unavailable private corporate resolvers to be skipped while Cisco is off, got %v", disconnected.Sets[0].Resolvers)
	}
	connected := adaptRuntimeConfigWith(c,
		func(name string) bool { return name == "en0" || name == "utun6" },
		func(ip net.IP) string {
			if ip.String() == "192.168.59.13" || ip.String() == "192.168.59.14" {
				return "utun6"
			}
			return "en0"
		},
	)
	offYAML, err := disconnected.YAML("127.0.0.1:9090", "secret", 7890)
	if err != nil {
		t.Fatal(err)
	}
	onYAML, err := connected.YAML("127.0.0.1:9090", "secret", 7890)
	if err != nil {
		t.Fatal(err)
	}
	var offDoc, onDoc map[string]any
	if err := yaml.Unmarshal(offYAML, &offDoc); err != nil {
		t.Fatal(err)
	}
	if err := yaml.Unmarshal(onYAML, &onDoc); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(offDoc["tun"], onDoc["tun"]) {
		t.Fatalf("TUN section differed between disconnected (%v) and connected (%v) Cisco states", offDoc["tun"], onDoc["tun"])
	}
}

func TestAdaptRuntimeConfigStripsMissingInterfaceForPublicResolver(t *testing.T) {
	c := DefaultConfig()
	c.Sets = []RouteSet{{
		ID:        "pub",
		Name:      "Public",
		Enabled:   true,
		Domains:   []string{"+.example.com"},
		Resolvers: []string{"1.1.1.1#Ethernet 2"},
		Action:    "DIRECT",
	}}
	got := adaptRuntimeConfigWith(c,
		func(name string) bool { return name == "en0" },
		func(net.IP) string { return "en0" },
	)
	want := []string{"1.1.1.1"}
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

func TestRuntimeDNSWatcherHotReloadsWhenCiscoConnectsAndDisconnects(t *testing.T) {
	origPoll, origDebounce, origFollowUp, origPeriodic := runtimeDNSPollInterval, runtimeDNSDebounceDelay, runtimeDNSFollowUpDelay, runtimeDNSPeriodicInterval
	runtimeDNSPollInterval = 15 * time.Millisecond
	runtimeDNSDebounceDelay = 10 * time.Millisecond
	runtimeDNSFollowUpDelay = 25 * time.Millisecond
	runtimeDNSPeriodicInterval = time.Hour
	defer func() {
		runtimeDNSPollInterval = origPoll
		runtimeDNSDebounceDelay = origDebounce
		runtimeDNSFollowUpDelay = origFollowUp
		runtimeDNSPeriodicInterval = origPeriodic
	}()

	m, _, _, _ := setupLiveSettings(t)
	var ciscoConnected atomic.Bool

	m.mu.Lock()
	m.dnsWatchEnabled = true
	m.tunnelSig = func() string {
		if ciscoConnected.Load() {
			return "utun5=198.18.0.1/30;utun6=192.168.254.125/24"
		}
		return "utun5=198.18.0.1/30"
	}
	m.runtimeAdapter = func(cfg Config) Config {
		return adaptRuntimeConfigWith(cfg,
			func(name string) bool {
				return name == "en0" || (ciscoConnected.Load() && name == "utun6")
			},
			func(ip net.IP) string {
				if ciscoConnected.Load() && (ip.String() == "192.168.59.13" || ip.String() == "192.168.59.14") {
					return "utun6"
				}
				return "en0"
			},
		)
	}
	m.mu.Unlock()

	var (
		mu       sync.Mutex
		payloads []map[string]any
	)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.Method == http.MethodGet {
			_, _ = w.Write([]byte(`{"mixed-port":45678,"mode":"rule","tun":{"enable":true}}`))
			return
		}
		var body struct {
			Payload string `json:"payload"`
		}
		_ = json.NewDecoder(req.Body).Decode(&body)
		var doc map[string]any
		if err := yaml.Unmarshal([]byte(body.Payload), &doc); err != nil {
			t.Error(err)
		}
		mu.Lock()
		payloads = append(payloads, doc)
		mu.Unlock()
		w.WriteHeader(204)
	}))
	defer server.Close()

	// Save Cisco route set while Cisco is initially disconnected.
	c := m.Config()
	c.Sets = append(c.Sets, RouteSet{
		ID:        "cisco",
		Name:      "Работа · Cisco",
		Enabled:   true,
		Domains:   []string{"+.exolve.ru"},
		Resolvers: []string{"192.168.59.13#Ethernet 2", "192.168.59.14#Ethernet 2"},
		Action:    "DIRECT",
		RealIP:    true,
		BypassTUN: true,
	})
	c.RouteOrder = append(c.RouteOrder, RouteRef{"set", "cisco"})
	m.endpoint = server.URL
	if err := m.SaveLive(context.Background(), c); err != nil {
		t.Fatal(err)
	}
	revAfterSave := m.Config().Revision

	m.mu.Lock()
	m.startRuntimeDNSWatcherLocked(m.process, m.done)
	m.mu.Unlock()

	waitForPayloads := func(wantCount int) map[string]any {
		t.Helper()
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			mu.Lock()
			n := len(payloads)
			var last map[string]any
			if n >= wantCount {
				last = payloads[n-1]
			}
			mu.Unlock()
			if last != nil {
				return last
			}
			time.Sleep(15 * time.Millisecond)
		}
		t.Fatalf("timed out waiting for %d reload payloads", wantCount)
		return nil
	}

	// 1. Cisco connects AFTER Yoru -> watcher hot-reloads with #utun6.
	ciscoConnected.Store(true)
	doc := waitForPayloads(2)
	dnsMap, _ := doc["dns"].(map[string]any)
	policies, _ := dnsMap["nameserver-policy"].(map[string]any)
	gotResolvers, _ := policies["+.exolve.ru"].([]any)
	if len(gotResolvers) != 2 || gotResolvers[0] != "192.168.59.13#utun6" || gotResolvers[1] != "192.168.59.14#utun6" {
		t.Fatalf("expected #utun6 resolvers after Cisco connect, got %v", gotResolvers)
	}
	if m.Config().Revision != revAfterSave {
		t.Fatalf("watcher must not mutate saved Revision: got %d, want %d", m.Config().Revision, revAfterSave)
	}

	// 2. Cisco disconnects -> watcher hot-reloads and drops unavailable private DNS.
	ciscoConnected.Store(false)
	doc = waitForPayloads(3)
	dnsMap, _ = doc["dns"].(map[string]any)
	policies, _ = dnsMap["nameserver-policy"].(map[string]any)
	if _, exists := policies["+.exolve.ru"]; exists {
		t.Fatalf("expected unavailable private Cisco DNS to be removed after disconnect, got %v", policies["+.exolve.ru"])
	}
	if m.Config().Revision != revAfterSave {
		t.Fatalf("watcher must not mutate saved Revision after disconnect: got %d, want %d", m.Config().Revision, revAfterSave)
	}
}
