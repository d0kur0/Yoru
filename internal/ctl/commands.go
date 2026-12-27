package ctl

import (
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/d0kur0/Yoru/internal/core"
)

const usage = `yoru-ctl [--json] [--config-dir DIR] [--timeout 35s] [--offline] COMMAND
  status | reload
  servers list | servers select ID-OR-NAME
  routing list | routing match --host HOST [--process NAME] [--ip IP]
  routing reorder KIND:ID KIND:ID ...   (complete order)
  rules list | rules add --type TYPE --value VALUE --action ACTION [--target ID]
  rules update ID [--type TYPE] [--value VALUE] [--action ACTION] [--target ID]
  rules move ID LOCATION | rules delete ID
  sets list | sets show KEY | sets create --name NAME [--action ACTION] [ITEMS]
  sets enable KEY | sets disable KEY | sets move KEY LOCATION | sets delete KEY
  sets add-item KEY ITEMS | sets remove-item KEY ITEMS
  connections list [--host TEXT] [--process TEXT] [--chain TEXT]
  connections close (--id ID | --host EXACT [--chain EXACT])
KEY = ID or unique name. LOCATION = --before ID | --after ID | --position top|bottom
ITEMS = repeat --domain, --keyword, --process or --cidr with a value.
Use --revision N for guarded edits. --offline permits writes only with Yoru stopped.
Also available via the main binary as: Yoru ctl ...
Examples
  yoru-ctl rules add --type DOMAIN --value comeback.pw --action DIRECT --position top
  yoru-ctl --json routing match --host link136-x.comeback.pw --process elementclient.exe`

type command struct {
	dir, method, path, kind, show string
	timeout                       time.Duration
	offline                       bool
	body                          map[string]any
	query                         url.Values
}

var syntax = errors.New("invalid arguments, see yoru-ctl --help")

func parse(args []string) (command, error) {
	c := command{method: "GET", timeout: 35 * time.Second, body: map[string]any{}, query: url.Values{}}
	var words []string
	opts := map[string][]string{}
	for i := 0; i < len(args); i++ {
		a := args[i]
		if !strings.HasPrefix(a, "--") {
			words = append(words, a)
			continue
		}
		switch a {
		case "--json":
			continue
		case "--offline":
			c.offline = true
			continue
		}
		key, v, ok := strings.Cut(a[2:], "=")
		if !ok {
			i++
			if i == len(args) || strings.HasPrefix(args[i], "--") {
				return c, syntax
			}
			v = args[i]
		}
		switch key {
		case "timeout":
			d, e := time.ParseDuration(v)
			if e != nil || d <= 0 {
				return c, syntax
			}
			c.timeout = d
		case "config-dir":
			if v == "" {
				return c, syntax
			}
			c.dir = v
		default:
			opts[key] = append(opts[key], v)
		}
	}
	if len(words) == 0 {
		return c, syntax
	}
	cmd := words[0]
	words = words[1:]
	if cmd != "status" && cmd != "reload" {
		if len(words) == 0 {
			return c, syntax
		}
		cmd += " " + words[0]
		words = words[1:]
	}
	key := ""
	if len(words) > 0 {
		key = words[0]
		if key == "" {
			return c, syntax
		}
	}
	need := 0
	allowed := ""
	const pos = " revision before after position"
	const items = " domain domains keyword keywords process processes cidr cidrs"
	const rule = "type value action target" + pos
	switch cmd {
	case "status":
		c.path = "status"
	case "reload":
		c.method, c.path = "POST", "core/reload"
	case "servers list":
		c.path = "servers"
	case "servers select":
		need = 1
		c.method, c.path = "POST", "servers/select"
		c.body["id"] = key
		allowed = "revision"
	case "routing list", "rules list", "sets list", "sets show":
		c.path = "routing"
		if cmd != "routing list" {
			c.kind = "rule"
			if strings.HasPrefix(cmd, "sets") {
				c.kind = "set"
			}
		}
		if cmd == "sets show" {
			need = 1
			c.show = key
		}
	case "routing match":
		c.method, c.path = "POST", "routing/match"
		allowed = "host process ip"
	case "routing reorder":
		c.method, c.path = "POST", "routing/reorder"
		allowed = "revision"
		need = len(words)
		var order []core.RouteRef
		for _, word := range words {
			kind, id, ok := strings.Cut(word, ":")
			if !ok || id == "" {
				return c, syntax
			}
			order = append(order, core.RouteRef{Kind: kind, ID: id})
		}
		if len(order) == 0 {
			return c, syntax
		}
		c.body["routeOrder"] = order
	case "rules add":
		c.method, c.path = "POST", "rules"
		allowed = rule
	case "sets create":
		c.method, c.path = "POST", "sets"
		allowed = "name action" + pos + items
	case "rules update", "rules move", "rules delete", "sets move", "sets delete", "sets enable", "sets disable", "sets add-item", "sets remove-item":
		need = 1
		group, op, _ := strings.Cut(cmd, " ")
		c.method, c.path = "PATCH", group+"/"+url.PathEscape(key)
		allowed = "revision"
		switch op {
		case "delete":
			c.method = "DELETE"
		case "update":
			allowed = rule
		case "move":
			allowed = pos
		case "enable", "disable":
			c.body["enabled"] = op == "enable"
		default:
			c.method = "POST"
			c.path += "/items"
			c.body["op"] = strings.TrimSuffix(op, "-item")
			allowed += items
		}
	case "connections list":
		c.path = "connections"
		allowed = "host process chain"
	case "connections close":
		c.path = "connections"
		c.method = "DELETE"
		allowed = "id host chain"
	default:
		return c, syntax
	}
	if len(words) != need {
		return c, syntax
	}
	for k, values := range opts {
		if k == "" || strings.ContainsAny(k, " \t") || !strings.Contains(" "+allowed+" ", " "+k+" ") {
			return c, syntax
		}
		if strings.HasPrefix(cmd, "sets ") && strings.Contains(items+" ", " "+k+" ") {
			field := strings.TrimSuffix(k, "s") + "s"
			if k == "process" || k == "processes" {
				field = "processes"
			}
			if _, ok := c.body[field]; ok {
				return c, syntax
			}
			c.body[field] = values
			continue
		}
		if len(values) != 1 {
			return c, syntax
		}
		v := values[0]
		if k == "revision" {
			n, e := strconv.ParseUint(v, 10, 64)
			if e != nil {
				return c, syntax
			}
			c.body[k] = n
		} else if c.method == "GET" {
			c.query.Set(k, v)
		} else {
			c.body[k] = v
		}
	}
	c.path = "/v1/" + c.path
	return c, nil
}
