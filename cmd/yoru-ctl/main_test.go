package main

import (
	"bytes"
	"encoding/json"
	"testing"

	"github.com/d0kur0/Yoru/internal/ctl"
)

func TestWrapperHelp(t *testing.T) {
	var stdout, stderr bytes.Buffer
	if code := ctl.Run([]string{"--json", "--help"}, &stdout, &stderr); code != 0 || stderr.Len() != 0 {
		t.Fatalf("exit %d: %s %s", code, stdout.String(), stderr.String())
	}
	var out map[string]string
	if err := json.Unmarshal(stdout.Bytes(), &out); err != nil || out["help"] == "" {
		t.Fatalf("unexpected help output: %s", stdout.String())
	}
}
