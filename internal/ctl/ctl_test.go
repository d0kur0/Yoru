package ctl

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/d0kur0/Yoru/internal/core"
)

func TestCLI(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("YORU_CONFIG_DIR", dir)
	m, e := core.New(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer m.Shutdown()
	c := core.DefaultConfig()
	c.ConfigSyncURL = "https://invalid.test/private-marker"
	if e = m.Save(c); e != nil {
		t.Fatal(e)
	}
	call := func(want int, args ...string) map[string]any {
		t.Helper()
		var stdout, stderr bytes.Buffer
		code := Run(append([]string{"--json"}, args...), &stdout, &stderr)
		var out map[string]any
		if code != want || stderr.Len() != 0 || strings.Contains(stdout.String(), "private-marker") || json.Unmarshal(stdout.Bytes(), &out) != nil {
			t.Fatalf("%v exit %d: %s %s", args, code, stdout.String(), stderr.String())
		}
		if (out["error"] != nil) != (want != 0) {
			t.Fatalf("bad error %v", out)
		}
		return out
	}
	server, e := m.StartControl("test")
	if e != nil {
		t.Fatal(e)
	}
	defer server.Close()
	if call(0, "status")["live"] != true {
		t.Fatal("not live")
	}
	call(1, "--offline", "sets", "create", "--name", "unsafe")
	call(1, "sets", "create", "--name", "BadTarget", "--action", "PROXY", "--target", "@fastest")
	id := call(0, "sets", "create", "--name", "Games", "--action", "PROXY")["id"].(string)
	call(0, "sets", "add-item", "games", "--domain", "comeback.pw", "--domain", "comeback.pw", "--process", "elementclient.exe")
	if len(m.Config().Sets[0].Domains) != 1 {
		t.Fatal("live edit")
	}
	call(0, "sets", "disable", id)
	call(0, "sets", "enable", "GAMES")
	rule := call(0, "rules", "add", "--type", "DOMAIN", "--value", "comeback.pw", "--action", "PROXY", "--target", "@fastest", "--position", "top")["id"].(string)
	if got := call(0, "routing", "match", "--host", "comeback.pw"); got["id"] != rule || got["target"] != "@fastest" {
		t.Fatalf("rule match: %v", got)
	}
	call(0, "rules", "update", rule, "--action", "DIRECT", "--target=")
	call(0, "routing", "reorder", "set:"+id, "rule:"+rule)
	call(0, "rules", "move", rule, "--before", id)
	call(0, "rules", "update", rule, "--action", "REJECT")
	call(1, "rules", "delete", rule, "--revision", "0")
	call(1, "connections", "close")
	call(1, "rules", "delete", rule, "--typo")
	info, e := core.ReadControl(dir)
	if e != nil {
		t.Fatal(e)
	}
	server.Close()
	if call(0, "status")["live"] != false {
		t.Fatal("fallback")
	}
	call(1, "rules", "delete", rule)
	call(0, "--offline", "rules", "delete", rule)
	call(0, "--offline", "sets", "remove-item", id, "--domain", "comeback.pw")
	if call(0, "routing", "match", "--host", "comeback.pw")["ruleType"] != "MATCH" {
		t.Fatal("offline match")
	}
	call(0, "--offline", "sets", "create", "--name", "Games")
	for _, args := range [][]string{{"sets", "show", "games"}, {"--offline", "sets", "disable", "Games"}} {
		if !strings.Contains(call(1, args...)["error"].(string), id) {
			t.Fatal("expected ambiguous IDs")
		}
	}
	for _, args := range [][]string{{"sets", "show", id}, {"sets", "list"}, {"rules", "list"}, {"servers", "list"}, {"routing", "list"}} {
		if call(0, args...)["live"] != false {
			t.Fatal("offline list")
		}
	}
	b, _ := json.Marshal(info)
	if e = os.WriteFile(filepath.Join(dir, "control.json"), b, 0600); e != nil {
		t.Fatal(e)
	}
	if call(0, "--timeout", "100ms", "status")["live"] != false {
		t.Fatal("unresponsive fallback")
	}
	call(1, "--offline", "sets", "delete", id)
}

func TestInvalidConfigUntouched(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "config.json")
	if e := os.WriteFile(file, []byte("broken"), 0600); e != nil {
		t.Fatal(e)
	}
	var output bytes.Buffer
	if Run([]string{"--config-dir", dir, "--offline", "sets", "create", "--name", "x"}, &output, &output) == 0 {
		t.Fatal("overwrote invalid file")
	}
	if b, e := os.ReadFile(file); e != nil || string(b) != "broken" {
		t.Fatal("changed invalid config")
	}
}

func TestCtlSubcommand(t *testing.T) {
	dir := t.TempDir()
	cfg := core.DefaultConfig()
	raw, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "config.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}

	// Non-ctl invocations must pass through to GUI startup.
	for _, args := range [][]string{nil, {"--minimized"}, {"status"}} {
		var stdout, stderr bytes.Buffer
		handled, code := HandleSubcommand(args, &stdout, &stderr)
		if handled || code != 0 || stdout.Len() != 0 || stderr.Len() != 0 {
			t.Fatalf("HandleSubcommand(%v) = (%v, %d), want (false, 0)", args, handled, code)
		}
	}

	// `Yoru ctl` with no subcommand prints help and exits 0.
	var helpOut, helpErr bytes.Buffer
	handled, code := HandleSubcommand([]string{"ctl"}, &helpOut, &helpErr)
	if !handled || code != 0 || !strings.Contains(helpOut.String(), "yoru-ctl") || helpErr.Len() != 0 {
		t.Fatalf("ctl help = (%v, %d, %q, %q)", handled, code, helpOut.String(), helpErr.String())
	}

	// `Yoru ctl --json --config-dir DIR status` works offline without GUI.
	var statusOut, statusErr bytes.Buffer
	handled, code = HandleSubcommand([]string{"ctl", "--json", "--config-dir", dir, "status"}, &statusOut, &statusErr)
	if !handled || code != 0 || statusErr.Len() != 0 {
		t.Fatalf("ctl status = (%v, %d, %q, %q)", handled, code, statusOut.String(), statusErr.String())
	}
	var status map[string]any
	if err := json.Unmarshal(statusOut.Bytes(), &status); err != nil || status["live"] != false {
		t.Fatalf("unexpected ctl status JSON: %s", statusOut.String())
	}

	// `Yoru ctl` propagates error exit code 1.
	var badOut, badErr bytes.Buffer
	handled, code = HandleSubcommand([]string{"ctl", "--json", "--config-dir", dir, "sets", "create", "--name", "Bad", "--target", "@fastest"}, &badOut, &badErr)
	if !handled || code != 1 || badErr.Len() != 0 {
		t.Fatalf("ctl bad args = (%v, %d, %q, %q)", handled, code, badOut.String(), badErr.String())
	}
}
