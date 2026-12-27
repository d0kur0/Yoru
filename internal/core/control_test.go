package core

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"gopkg.in/yaml.v3"
)

func startTestControl(t *testing.T, m *Manager) *ControlServer {
	t.Helper()
	s, err := m.StartControl("test")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	return s
}
func callControl(t *testing.T, s *ControlServer, method, path, body string, want int) map[string]any {
	t.Helper()
	req, err := http.NewRequest(method, fmt.Sprintf("http://127.0.0.1:%d/v1/%s", s.info.Port, path), strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+s.info.Token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		t.Fatalf("%s %s: %d want %d", method, path, res.StatusCode, want)
	}
	var result map[string]any
	if json.Unmarshal(data, &result) != nil {
		t.Fatal("not JSON")
	}
	for _, secret := range []string{s.info.Token, "sensitive-marker", "test-public-key", validConfig().Servers[0].Secret, "example.com"} {
		if bytes.Contains(data, []byte(secret)) {
			t.Fatal("secret in response")
		}
	}
	return result
}
func TestControlDiscoveryAndSecurity(t *testing.T) {
	m, _, _ := testManager(t)
	c := m.Config()
	c.ConfigSyncURL = "https://example.com/sensitive-marker"
	c.Subscriptions = []Subscription{{ID: "sub", URL: c.ConfigSyncURL, Interval: "1"}}
	c.Servers[0].Options = map[string]any{"password": "sensitive-marker"}
	if err := m.Save(c); err != nil {
		t.Fatal(err)
	}
	m.lastError = "sensitive-marker"
	file := filepath.Join(m.dir, "control.json")
	if err := os.WriteFile(file, []byte("{}"), 0644); err != nil {
		t.Fatal(err)
	}
	s := startTestControl(t, m)
	info, err := ReadControl(m.dir)
	if err != nil || info.PID != os.Getpid() || info.Token != s.info.Token {
		t.Fatal("discovery")
	}
	if stat, err := os.Stat(file); err != nil || runtime.GOOS != "windows" && stat.Mode().Perm() != 0600 {
		t.Fatal("permissions")
	}
	local := fmt.Sprintf("localhost:%d", info.Port)
	for _, tc := range []struct {
		host, token string
		status      int
	}{{local, "", 401}, {local, "bad", 401}, {"rebind.invalid", info.Token, 401}, {"localhost:1", info.Token, 401}, {local, info.Token, 200}} {
		req := httptest.NewRequest("GET", "/v1/status", nil)
		req.Host = tc.host
		if tc.token != "" {
			req.Header.Set("Authorization", "Bearer "+tc.token)
		}
		w := httptest.NewRecorder()
		s.server.Handler.ServeHTTP(w, req)
		if w.Code != tc.status {
			t.Fatalf("status %d", w.Code)
		}
	}
	for _, p := range []string{"status", "servers", "routing"} {
		callControl(t, s, "GET", p, "", 200)
	}
	callControl(t, s, "POST", "rules", strings.Repeat("x", 1<<20+1), 413)
	if other, err := m.StartControl("duplicate"); err == nil {
		other.Close()
		t.Fatal("live discovery overwritten")
	}
	if i, err := ReadControl(m.dir); err != nil || i.Token != info.Token {
		t.Fatal("live discovery changed")
	}
	replacement := info
	replacement.Token = strings.Repeat("a", 64)
	data, _ := json.Marshal(replacement)
	if err := atomicWrite(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	s.Close()
	if i, err := ReadControl(m.dir); err != nil || i.Token != replacement.Token {
		t.Fatal("deleted replacement")
	}
	data, _ = json.Marshal(info)
	if err := atomicWrite(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	s.Close()
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatal("discovery not removed")
	}
}
func TestControlLockWait(t *testing.T) {
	dir := t.TempDir()
	first, err := LockControl(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer first.Close()
	start := time.Now()
	if lock, err := LockControlTimeout(dir, 50*time.Millisecond); err == nil {
		lock.Close()
		t.Fatal("concurrent lock acquired")
	} else if !controlBusy(err) || time.Since(start) < 50*time.Millisecond {
		t.Fatalf("lock did not wait for timeout: %v", err)
	}
	released := make(chan error, 1)
	go func() {
		time.Sleep(60 * time.Millisecond)
		released <- first.Close()
	}()
	lock, err := LockControlTimeout(dir, 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()
	if err := <-released; err != nil {
		t.Fatal(err)
	}
}

func TestControlMaskedSelection(t *testing.T) {
	m, _, _ := testManager(t)
	server := startTestControl(t, m)
	for _, name := range []string{"host", "secret", "key"} {
		c := m.Config()
		s := &c.Servers[0]
		s.Name = map[string]string{"host": s.Host, "secret": s.Secret, "key": s.PublicKey}[name]
		if err := m.Save(c); err != nil {
			t.Fatal(err)
		}
		list := callControl(t, server, "GET", "servers", "", 200)
		if list["servers"].([]any)[0].(map[string]any)["name"] != s.ID {
			t.Fatal("masked name exposed")
		}
		for _, field := range []string{"id", "name"} {
			b, _ := json.Marshal(object{field: s.Name})
			callControl(t, server, "POST", "servers/select", string(b), 400)
		}
		if m.Config().Revision != c.Revision+1 {
			t.Fatal("masked lookup committed")
		}
		callControl(t, server, "POST", "servers/select", `{"name":"a"}`, 200)
	}
}

func TestControlLiveTransactions(t *testing.T) {
	m, runner, _, _ := setupLiveSettings(t)
	before := m.Config()
	before.Subscriptions = []Subscription{{ID: "feed", URL: "https://example.com/sensitive-marker", Interval: "1"}}
	if err := m.Save(before); err != nil {
		t.Fatal(err)
	}
	m.downloadClient = &http.Client{Transport: transportFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("trojan://synthetic@node.invalid:443#Node"))}, nil
	})}
	orig, _ := before.YAML("127.0.0.1:1234", "test", 45678)
	var original map[string]any
	if e := yaml.Unmarshal(orig, &original); e != nil {
		t.Fatal(e)
	}
	controller := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			fmt.Fprint(w, `{"mixed-port":45678,"mode":"rule","tun":{"enable":false}}`)
			return
		}
		var b struct{ Payload string }
		var doc map[string]any
		if r.URL.Query().Get("force") != "false" || json.NewDecoder(r.Body).Decode(&b) != nil || yaml.Unmarshal([]byte(b.Payload), &doc) != nil || !reflect.DeepEqual(doc["tun"], original["tun"]) {
			t.Error("unexpected reload or TUN change")
		}
		w.WriteHeader(204)
	}))
	defer controller.Close()
	m.endpoint = controller.URL
	s := startTestControl(t, m)
	call := func(method, path, b string) map[string]any {
		t.Helper()
		return callControl(t, s, method, path, b, 200)
	}
	callControl(t, s, "POST", "sets", `{"name":"Games","action":"PROXY","target":"a"}`, 400)
	set := call("POST", "sets", `{"name":"Games","action":"PROXY","processes":["elementclient.exe"]}`)["id"].(string)
	rule := call("POST", "rules", `{"type":"DOMAIN","value":"comeback.pw","action":"DIRECT","position":"top"}`)["id"].(string)
	callControl(t, s, "PATCH", "rules/"+rule, `{"revision":0,"action":"REJECT"}`, 409)
	for range 2 {
		call("POST", "sets/GAMES/items", `{"op":"add","domains":["comeback.pw","comeback.pw","remove.test"]}`)
	}
	call("POST", "sets/"+set+"/items", `{"op":"remove","domains":["remove.test"]}`)
	call("PATCH", "rules/"+rule, `{"position":"bottom","action":"REJECT"}`)
	call("POST", "core/reload", "")
	m.RefreshDue(t.Context())
	c := m.Config()
	if c.Subscriptions[0].Updated == "" || len(c.Servers) != 2 {
		t.Fatal("fake subscription did not refresh")
	}
	if c.RouteOrder[0].ID != set || len(c.Sets[0].Domains) != 1 || c.Sets[0].Domains[0] != "comeback.pw" {
		t.Fatal("order/items")
	}
	b, e := os.ReadFile(filepath.Join(m.dir, "config.json"))
	if e != nil {
		t.Fatal(e)
	}
	disk, e := DecodeConfig(b)
	if e != nil || !reflect.DeepEqual(c, disk) {
		t.Fatal("disk differs")
	}
	if got := call("POST", "routing/match", `{"host":"comeback.pw"}`); got["target"] != "" || got["targetName"] != "" || got["kind"] != "set" {
		t.Fatal("set match")
	}
	order, _ := json.Marshal(object{"routeOrder": []RouteRef{{"rule", rule}, {"set", set}}})
	call("POST", "routing/reorder", string(order))
	if m.Config().RouteOrder[0].ID != rule {
		t.Fatal("reorder")
	}
	callControl(t, s, "POST", "routing/reorder", `{"routeOrder":[]}`, 400)
	call("DELETE", "rules/"+rule, "")
	call("DELETE", "sets/"+set, "")
	if len(m.Config().RouteOrder) != 0 || runner.starts != 1 {
		t.Fatal("delete/restart")
	}
}
func TestControlSelect(t *testing.T) {
	m, runner, controller, baseline := setupServerSwitch(t, "select")
	server := startTestControl(t, m)
	callControl(t, server, "POST", "servers/select", `{"name":"b"}`, 200)
	payloads := controller.takePayloads()
	if len(payloads) != 1 || m.Config().Selected != "b" || runner.starts != 1 {
		t.Fatal("selection was not applied live")
	}
	checkSwitchPayload(t, payloads[0], baseline)
	if !reflect.DeepEqual(switchGroup(t, payloads[0])["proxies"], []any{"server-b", "server-a"}) {
		t.Fatal("incorrect PROXY order")
	}
	controller.failOnce()
	callControl(t, server, "POST", "servers/select", `{"id":"a"}`, 400)
	if m.Config().Selected != "b" || runner.starts != 1 {
		t.Fatal("failed selection committed")
	}
}

func TestControlTrace(t *testing.T) {
	c := DefaultConfig()
	c.Sets = []RouteSet{{ID: "off", Name: "off", Action: "REJECT", Domains: []string{"+.pw"}}, {ID: "apps", Name: "apps", Enabled: true, Action: "PROXY", Processes: []string{"elementclient.exe"}, Domains: []string{"+.example.org"}, Keywords: []string{"needle"}, CIDRs: []string{"192.0.2.0/24"}}}
	c.Rules = []Rule{{ID: "root", Type: "DOMAIN", Value: "comeback.pw", Action: "DIRECT"}, {ID: "browser", Type: "PROCESS-NAME", Value: "chrome.exe", Action: "REJECT"}}
	c.normalize()
	for _, tc := range []struct{ host, process, ip, typ, action string }{
		{"comeback.pw", "chrome.exe", "", "DOMAIN", "DIRECT"},
		{"link136-x.comeback.pw", "chrome.exe", "", "PROCESS-NAME", "REJECT"},
		{"link136-x.comeback.pw", "elementclient.exe", "", "PROCESS-NAME", "PROXY"},
		{"link136-x.comeback.pw", "", "", "MATCH", "DIRECT"},
		{"x.example.org", "", "", "DOMAIN-SUFFIX", "PROXY"},
		{"xxneedle.net", "", "", "DOMAIN-KEYWORD", "PROXY"},
		{"", "", "192.0.2.42", "IP-CIDR", "PROXY"},
	} {
		out := object{}
		if !traceRoute(c, matchInput{tc.host, tc.process, tc.ip}, out) || out["ruleType"] != tc.typ || out["action"] != tc.action {
			t.Errorf("%v got %v", tc, out)
		}
	}
}
func TestControlConnections(t *testing.T) {
	m, _, _, _ := setupLiveSettings(t)
	var mu sync.Mutex
	var deleted []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "DELETE" {
			mu.Lock()
			defer mu.Unlock()
			deleted = append(deleted, r.URL.Path)
			w.WriteHeader(204)
			return
		}
		fmt.Fprint(w, `{"connections":[{"id":"one","metadata":{"host":"comeback.pw","process":"chrome.exe","destinationPort":"443","processPath":"sensitive-marker"},"chains":["DIRECT"]},{"id":"two","metadata":{"host":"link136-x.comeback.pw","process":"elementclient.exe"},"chains":["DIRECT"]},{"id":"three","metadata":{"host":"comeback.pw"},"chains":["PROXY"]}]}`)
	}))
	defer server.Close()
	m.endpoint = server.URL
	s := startTestControl(t, m)
	got := callControl(t, s, "GET", "connections?host=back&process=CHROME&chain=dir", "", 200)
	if len(got["connections"].([]any)) != 1 {
		t.Fatal("list")
	}
	for _, b := range []string{"", "{}", `{"chain":"DIRECT"}`, `{"id":"one","host":"comeback.pw"}`} {
		callControl(t, s, "DELETE", "connections", b, 400)
	}
	callControl(t, s, "DELETE", "connections", `{"host":"COMEBACK.PW","chain":"DIRECT"}`, 200)
	mu.Lock()
	defer mu.Unlock()
	if !reflect.DeepEqual(deleted, []string{"/connections/one"}) {
		t.Fatal(deleted)
	}
}

func TestControlSchemaV181Compatibility(t *testing.T) {
	m, _, _ := testManager(t)
	c := m.Config()
	bServer := c.Servers[0]
	bServer.ID = "b"
	bServer.Name = "Server B"
	c.Servers = append(c.Servers, bServer)
	if err := m.Save(c); err != nil {
		t.Fatal(err)
	}
	s := startTestControl(t, m)
	call := func(method, path, body string) map[string]any {
		t.Helper()
		return callControl(t, s, method, path, body, 200)
	}

	// RouteSet must not accept unknown v1.8.1 fields such as target.
	callControl(t, s, "POST", "sets", `{"name":"Bad","action":"PROXY","target":"a"}`, 400)

	setID := call("POST", "sets", `{"name":"Games","action":"PROXY","processes":["elementclient.exe"]}`)["id"].(string)
	callControl(t, s, "PATCH", "sets/"+setID, `{"target":"a"}`, 400)
	call("POST", "sets/"+setID+"/items", `{"op":"add","domains":["comeback.pw","+.game.invalid"],"keywords":["patcher"],"cidrs":["198.51.100.0/24"]}`)

	// Single rules preserve v1.8.1 Rule.Target support.
	ruleID := call("POST", "rules", `{"type":"DOMAIN","value":"pinned.invalid","action":"PROXY","target":"a","position":"top"}`)["id"].(string)
	call("PATCH", "rules/"+ruleID, `{"target":"b"}`)

	order, _ := json.Marshal(object{"routeOrder": []RouteRef{{"set", setID}, {"rule", ruleID}}})
	call("POST", "routing/reorder", string(order))
	call("POST", "servers/select", `{"id":"b"}`)

	// Routing view exposes target only for rules, never for sets.
	routing := call("GET", "routing", "")
	items := routing["items"].([]any)
	if len(items) != 2 {
		t.Fatalf("expected 2 routing items, got %d", len(items))
	}
	setItem := items[0].(map[string]any)
	ruleItem := items[1].(map[string]any)
	if setItem["kind"] != "set" || setItem["target"] != "" || setItem["targetName"] != "" {
		t.Fatalf("unexpected set view: %v", setItem)
	}
	if ruleItem["kind"] != "rule" || ruleItem["target"] != "b" || ruleItem["targetName"] != "Server B" {
		t.Fatalf("unexpected rule view: %v", ruleItem)
	}

	// Verify on-disk config.json strictly matches the v1.8.1 Config schema.
	diskBytes, err := os.ReadFile(filepath.Join(m.dir, "config.json"))
	if err != nil {
		t.Fatal(err)
	}
	disk, err := DecodeConfig(diskBytes)
	if err != nil {
		t.Fatalf("DecodeConfig failed: %v", err)
	}
	if !reflect.DeepEqual(m.Config(), disk) {
		t.Fatal("in-memory config differs from decoded config.json")
	}
	var strictCfg Config
	dec := json.NewDecoder(bytes.NewReader(diskBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&strictCfg); err != nil {
		t.Fatalf("strict DecodeConfig failed: %v", err)
	}
	if err := dec.Decode(new(any)); err != io.EOF {
		t.Fatalf("trailing JSON data: %v", err)
	}

	// Verify raw RouteSet JSON keys are strictly within the v1.8.1 schema.
	allowedSetKeys := map[string]bool{
		"id": true, "name": true, "enabled": true, "domains": true, "keywords": true,
		"processes": true, "cidrs": true, "action": true, "resolvers": true, "realIP": true, "bypassTUN": true,
	}
	var rawCfg map[string]any
	if err := json.Unmarshal(diskBytes, &rawCfg); err != nil {
		t.Fatal(err)
	}
	for _, entry := range rawCfg["sets"].([]any) {
		setMap := entry.(map[string]any)
		for k := range setMap {
			if !allowedSetKeys[k] {
				t.Fatalf("unexpected RouteSet field %q in config.json", k)
			}
		}
	}

	// Verify portable yoru-route-sets v1 round-trip with DisallowUnknownFields.
	exported, err := EncodeRouteSets(disk.OrderedRouteSets())
	if err != nil {
		t.Fatalf("EncodeRouteSets failed: %v", err)
	}
	if bytes.Contains(exported, []byte(`"target"`)) {
		t.Fatalf("exported route sets contain target field: %s", exported)
	}
	decodedSets, err := DecodeRouteSets(exported)
	if err != nil {
		t.Fatalf("DecodeRouteSets failed: %v", err)
	}
	if len(decodedSets) != 1 || decodedSets[0].Name != "Games" || decodedSets[0].Action != "PROXY" || len(decodedSets[0].Domains) != 2 || len(decodedSets[0].Keywords) != 1 || len(decodedSets[0].Processes) != 1 || len(decodedSets[0].CIDRs) != 1 {
		t.Fatalf("decoded route sets mismatch: %+v", decodedSets)
	}
}
