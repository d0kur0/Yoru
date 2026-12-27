package ctl

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"text/tabwriter"
	"unicode"

	"github.com/d0kur0/Yoru/internal/core"
)

// HandleSubcommand handles `Yoru ctl ...` before GUI initialization.
func HandleSubcommand(args []string, stdout, stderr io.Writer) (bool, int) {
	if len(args) == 0 || args[0] != "ctl" {
		return false, 0
	}
	return true, Run(args[1:], stdout, stderr)
}

func Run(args []string, stdout, stderr io.Writer) int {
	asJSON := slices.Contains(args, "--json")
	if len(args) == 0 || slices.Contains(args, "--help") || slices.Contains(args, "-h") {
		if asJSON {
			_ = json.NewEncoder(stdout).Encode(map[string]string{"help": usage})
		} else {
			fmt.Fprintln(stdout, usage)
		}
		return 0
	}
	c, e := parse(args)
	var result map[string]any
	if e == nil {
		result, e = c.execute()
	}
	if e != nil {
		if asJSON {
			_ = json.NewEncoder(stdout).Encode(map[string]string{"error": e.Error()})
		} else {
			fmt.Fprintln(stderr, e)
		}
		return 1
	}
	if asJSON {
		_ = json.NewEncoder(stdout).Encode(result)
	} else {
		printResult(stdout, result)
	}
	return 0
}

func (c command) execute() (map[string]any, error) {
	dir := c.dir
	if dir == "" {
		dir = os.Getenv("YORU_CONFIG_DIR")
	}
	if dir == "" {
		base, e := os.UserConfigDir()
		if e != nil {
			return nil, errors.New("specify --config-dir")
		}
		dir = filepath.Join(base, "Yoru")
	}
	ctx, cancel := context.WithTimeout(context.Background(), c.timeout)
	defer cancel()
	u, e := url.Parse(c.path)
	if e != nil {
		return nil, syntax
	}
	u.RawQuery = c.query.Encode()
	var data []byte
	if c.method != "GET" {
		data, _ = json.Marshal(c.body)
	}
	var result map[string]any
	info, err := core.ReadControl(dir)
	if !c.offline && err == nil && core.ControlAlive(info.PID) {
		result, e = c.request(ctx, info, u, data)
		if e != nil && (!core.ControlReadOnly(c.method, c.path) || !errors.Is(e, unavailable)) {
			return nil, e
		}
	}
	if result == nil {
		result, e = core.OfflineControl(ctx, dir, c.method, u, data, c.offline)
		if e != nil {
			return nil, e
		}
		// Share the same representation for list filtering and presentation.
		b, _ := json.Marshal(result)
		result, e = readObject(bytes.NewReader(b))
		if e != nil {
			return nil, e
		}
	}
	if c.kind != "" {
		items, _ := result["items"].([]any)
		filtered, matching := []any{}, []any{}
		ids := []string{}
		for _, entry := range items {
			item, _ := entry.(map[string]any)
			if item["kind"] != c.kind {
				continue
			}
			filtered = append(filtered, item)
			if c.show == "" {
				continue
			}
			if item["id"] == c.show {
				result["item"] = item
				delete(result, "items")
				return result, nil
			}
			name, _ := item["name"].(string)
			if strings.EqualFold(name, c.show) {
				matching = append(matching, item)
				ids = append(ids, fmt.Sprint(item["id"]))
			}
		}
		if c.show != "" {
			if len(matching) == 0 {
				return nil, errors.New("set not found")
			}
			if len(matching) > 1 {
				return nil, errors.New("ambiguous set, matching IDs: " + strings.Join(ids, ", "))
			}
			result["item"] = matching[0]
			delete(result, "items")
		} else {
			result["items"] = filtered
		}
	}
	return result, nil
}

var unavailable = errors.New("Yoru control unavailable, check status before retrying")

func readObject(r io.Reader) (map[string]any, error) {
	d := json.NewDecoder(r)
	d.UseNumber()
	var result map[string]any
	if d.Decode(&result) != nil || result == nil || d.Decode(new(any)) != io.EOF {
		return nil, unavailable
	}
	return result, nil
}

func (c command) request(ctx context.Context, i core.ControlInfo, u *url.URL, b []byte) (map[string]any, error) {
	endpoint := "http://127.0.0.1:" + strconv.Itoa(i.Port) + u.RequestURI()
	req, e := http.NewRequestWithContext(ctx, c.method, endpoint, bytes.NewReader(b))
	if e != nil {
		return nil, syntax
	}
	req.Header.Set("Authorization", "Bearer "+i.Token)
	req.Header.Set("Content-Type", "application/json")
	// RoundTrip never follows redirects and this transport ignores HTTP_PROXY.
	transport := http.Transport{DisableKeepAlives: true}
	res, e := transport.RoundTrip(req)
	if e != nil {
		return nil, unavailable
	}
	defer res.Body.Close()
	result, e := readObject(io.LimitReader(res.Body, 64<<20))
	if e != nil {
		return nil, e
	}
	if res.StatusCode != 200 {
		if msg, ok := result["error"].(string); ok {
			return nil, errors.New(msg)
		}
		return nil, unavailable
	}
	return result, nil
}

func printable(value any) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, fmt.Sprint(value))
}

func printResult(w io.Writer, obj map[string]any) {
	if obj["live"] == false {
		fmt.Fprintln(w, "Offline (config.json)")
	}
	for _, key := range []string{"servers", "items", "connections"} {
		rows, ok := obj[key].([]any)
		if !ok {
			continue
		}
		if n, ok := obj["revision"]; ok {
			fmt.Fprintln(w, "Revision", n)
		}
		cols := map[string]string{"servers": "id name protocol selected latencyMs", "items": "kind id enabled name type action target", "connections": "id host destinationIP process chains rule"}[key]
		t := tabwriter.NewWriter(w, 0, 4, 2, ' ', 0)
		fmt.Fprintln(t, strings.ReplaceAll(cols, " ", "\t"))
		for _, row := range rows {
			item, _ := row.(map[string]any)
			for _, k := range strings.Fields(cols) {
				fmt.Fprintf(t, "%s\t", printable(item[k]))
			}
			fmt.Fprintln(t)
		}
		_ = t.Flush()
		return
	}
	if item, ok := obj["item"].(map[string]any); ok {
		obj = item
	}
	keys := make([]string, 0, len(obj))
	for key := range obj {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	t := tabwriter.NewWriter(w, 0, 4, 2, ' ', 0)
	for _, key := range keys {
		if key == "live" {
			continue
		}
		fmt.Fprintf(t, "%s\t%s\n", key, printable(obj[key]))
	}
	_ = t.Flush()
}
