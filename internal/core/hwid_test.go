package core

import (
	"context"
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
)

var remnawaveHWIDPattern = regexp.MustCompile(`^[a-zA-Z0-9=-]{10,64}$`)

func TestHashHWIDMatchesRemnawaveContractAndHidesRawID(t *testing.T) {
	raw := "12345678-ABCD-EF01-2345-6789ABCDEF01"
	got := hashHWID(raw)
	if !remnawaveHWIDPattern.MatchString(got) {
		t.Fatalf("hwid %q does not match Remnawave pattern", got)
	}
	if strings.Contains(strings.ToLower(got), "12345678") {
		t.Fatalf("hwid %q exposes raw machine UUID", got)
	}
	if got != hashHWID("  "+raw+"\n") {
		t.Fatal("hashHWID should be deterministic and ignore surrounding whitespace")
	}
	if got == hashHWID("different-id") {
		t.Fatal("distinct raw IDs produced identical HWID")
	}
}

func TestFallbackDeviceIDPersistsAcrossCalls(t *testing.T) {
	dir := t.TempDir()
	first := fallbackDeviceID(dir)
	second := fallbackDeviceID(dir)
	if len(first) < 16 || first != second {
		t.Fatalf("fallback device ID was not stable: %q vs %q", first, second)
	}
}

func TestFetchSubscriptionSendsHWIDHeaders(t *testing.T) {
	m, _, _ := testManager(t)
	var captured http.Header
	m.downloadClient = &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			captured = req.Header.Clone()
			body := "vless://11111111-1111-1111-1111-111111111111@example.com:443?type=raw&security=tls#TestNode\n"
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     make(http.Header),
				Body:       io.NopCloser(strings.NewReader(body)),
			}, nil
		}),
	}
	servers, err := m.FetchSubscription(context.Background(), Subscription{
		ID:   "sub-remna",
		Name: "Remnawave",
		URL:  "https://sub.example.com/token",
	})
	if err != nil {
		t.Fatalf("FetchSubscription failed: %v", err)
	}
	if len(servers) != 1 || servers[0].Name != "TestNode" {
		t.Fatalf("unexpected parsed servers: %+v", servers)
	}
	if ua := captured.Get("User-Agent"); ua != "Mihomo-Desktop" {
		t.Fatalf("unexpected User-Agent: %q", ua)
	}
	hwid := captured.Get("x-hwid")
	if !remnawaveHWIDPattern.MatchString(hwid) {
		t.Fatalf("invalid x-hwid header: %q", hwid)
	}
	for _, key := range []string{"x-device-os", "x-ver-os", "x-device-model"} {
		if captured.Get(key) == "" {
			t.Fatalf("missing required device header %s", key)
		}
	}

	// Verify UpdateSubscription sends the exact same HWID headers on refresh.
	c := m.Config()
	c.Subscriptions = []Subscription{{ID: "sub-remna", Name: "Remnawave", URL: "https://sub.example.com/token", Interval: "24"}}
	c.Servers = servers
	c.Selected = servers[0].ID
	if err := m.Save(c); err != nil {
		t.Fatal(err)
	}
	captured = nil
	if _, err := m.UpdateSubscription(context.Background(), "sub-remna"); err != nil {
		t.Fatalf("UpdateSubscription failed: %v", err)
	}
	if captured.Get("x-hwid") != hwid {
		t.Fatalf("UpdateSubscription x-hwid mismatch: got %q, want %q", captured.Get("x-hwid"), hwid)
	}
}
