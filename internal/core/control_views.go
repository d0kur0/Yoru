package core

import (
	"context"
	"net"
	"net/url"
	"path"
	"slices"
	"strings"
)

// Link import may use the endpoint itself as a fallback display name.
func controlServerName(s Server) string {
	if strings.EqualFold(s.Name, s.Host) || strings.Contains(s.Name, "://") ||
		(s.Secret != "" && s.Name == s.Secret) || (s.PublicKey != "" && s.Name == s.PublicKey) {
		return s.ID
	}
	return s.Name
}

func targetName(c Config, id string) string {
	if id == "" {
		return ""
	}
	if id == "@fastest" {
		return "AUTO"
	}
	for _, s := range c.Servers {
		if s.ID == id {
			return controlServerName(s)
		}
	}
	return ""
}

type routeEntry struct {
	Rule
	set *RouteSet
}

func entries(c Config) map[RouteRef]routeEntry {
	byRef := make(map[RouteRef]routeEntry, len(c.RouteOrder))
	for _, r := range c.Rules {
		byRef[RouteRef{"rule", r.ID}] = routeEntry{Rule: r}
	}
	for i, s := range c.Sets {
		byRef[RouteRef{"set", s.ID}] = routeEntry{Rule: Rule{Action: s.Action}, set: &c.Sets[i]}
	}
	return byRef
}
func routingItems(c Config) []object {
	byRef := entries(c)
	result := make([]object, 0, len(c.RouteOrder))
	for _, ref := range c.RouteOrder {
		r := byRef[ref]
		item := object{"id": ref.ID, "kind": ref.Kind, "enabled": true, "name": r.Value, "action": r.Action, "target": r.Target, "targetName": targetName(c, r.Target), "type": r.Type, "value": r.Value, "noResolve": r.NoResolve}
		if s := r.set; s != nil {
			item["enabled"], item["name"] = s.Enabled, s.Name
			item["domains"], item["keywords"], item["processes"], item["cidrs"] = s.Domains, s.Keywords, s.Processes, s.CIDRs
			dns := slices.Clone(s.Resolvers)
			for i, d := range dns {
				if u, e := url.Parse(d); e == nil && u.Host != "" {
					dns[i] = u.Scheme + "://" + u.Host
				}
			}
			item["dnsServers"], item["bypassTUN"], item["realIP"] = dns, s.BypassTUN, s.RealIP
		}
		result = append(result, item)
	}
	return result
}

type matchInput struct{ Host, Process, IP string }

func traceRoute(c Config, q matchInput, out object) bool {
	ip := net.ParseIP(q.IP)
	if q.IP != "" && ip == nil || q == (matchInput{}) {
		return false
	}
	host := strings.TrimSuffix(strings.ToLower(q.Host), ".")
	proc := strings.ToLower(strings.ReplaceAll(q.Process, "\\", "/"))
	matches := func(r Rule) bool {
		v := strings.ToLower(r.Value)
		switch r.Type {
		case "DOMAIN":
			return host == v
		case "DOMAIN-SUFFIX":
			return host == v || strings.HasSuffix(host, "."+v)
		case "DOMAIN-KEYWORD":
			return strings.Contains(host, v)
		case "IP-CIDR", "IP-CIDR6":
			_, network, e := net.ParseCIDR(v)
			return e == nil && network.Contains(ip)
		case "PROCESS-NAME", "PROCESS-PATH", "PROCESS-NAME-WILDCARD", "PROCESS-PATH-WILDCARD":
			if proc == "" {
				return false
			}
			value := proc
			if strings.HasPrefix(r.Type, "PROCESS-NAME") {
				value = path.Base(proc)
			}
			v = strings.ReplaceAll(v, "\\", "/")
			if strings.HasSuffix(r.Type, "-WILDCARD") {
				ok, _ := path.Match(v, value)
				return ok
			}
			return value == v
		}
		return false
	}
	report := func(index int, ref RouteRef, name string, r Rule) {
		out["matched"], out["index"], out["kind"], out["id"], out["name"] = index >= 0, index, ref.Kind, ref.ID, name
		out["ruleType"], out["ruleValue"], out["action"], out["target"], out["targetName"] = r.Type, r.Value, r.Action, r.Target, targetName(c, r.Target)
		if r.Target != "" && c.ruleOutbound(r) == "REJECT" {
			out["action"] = "REJECT"
		}
	}
	byRef := entries(c)
	for i, ref := range c.RouteOrder {
		entry := byRef[ref]
		name, rules := entry.Value, []Rule{entry.Rule}
		if s := entry.set; s != nil {
			if !s.Enabled {
				continue
			}
			// Use the YAML generator's exact expansion order and domain semantics.
			name, rules = s.Name, (Config{Sets: []RouteSet{*s}}).expanded().Rules
		}
		for _, r := range rules {
			if matches(r) {
				report(i, ref, name, r)
				return true
			}
		}
	}
	report(-1, RouteRef{Kind: "default"}, "", Rule{Type: "MATCH", Action: c.DefaultAction})
	return true
}

type connectionView struct {
	ID              string   `json:"id"`
	Host            string   `json:"host"`
	DestinationIP   string   `json:"destinationIP"`
	DestinationPort string   `json:"destinationPort"`
	Process         string   `json:"process"`
	Rule            string   `json:"rule"`
	RulePayload     string   `json:"rulePayload"`
	Chains          []string `json:"chains"`
	Upload          uint64   `json:"upload"`
	Download        uint64   `json:"download"`
	Start           string   `json:"start"`
}

func (m *Manager) controlConnections(ctx context.Context, method string, query url.Values, data []byte) (object, error) {
	closeMatches := method == "DELETE"
	var filter struct{ ID, Host, Chain, Process string }
	filter.ID, filter.Host, filter.Chain, filter.Process = query.Get("id"), query.Get("host"), query.Get("chain"), query.Get("process")
	if closeMatches {
		if len(data) > 0 && (len(query) > 0 || !decodeInput(data, &filter)) {
			return nil, errInvalid
		}
		if (filter.ID == "") == (filter.Host == "") || filter.ID != "" && filter.Chain != "" || filter.Process != "" {
			return nil, errInvalid
		}
	}
	var raw struct {
		Connections []struct {
			connectionView
			Metadata struct{ Host, DestinationIP, DestinationPort, Process, ProcessPath string }
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.api(ctx, "GET", "/connections", nil, &raw) != nil {
		return nil, errLive
	}
	match := func(s, key string) bool {
		if key == "" {
			return true
		}
		if closeMatches {
			return strings.EqualFold(s, key)
		}
		return strings.Contains(strings.ToLower(s), strings.ToLower(key))
	}
	list := []connectionView{}
	closed := 0
	for _, conn := range raw.Connections {
		v, meta := conn.connectionView, conn.Metadata
		v.Host, v.DestinationIP, v.DestinationPort, v.Process = meta.Host, meta.DestinationIP, meta.DestinationPort, meta.Process
		if v.Process == "" && meta.ProcessPath != "" {
			v.Process = path.Base(strings.ReplaceAll(meta.ProcessPath, "\\", "/"))
		}
		if filter.ID != "" && v.ID != filter.ID || !match(v.Host, filter.Host) || !match(v.Process, filter.Process) || filter.Chain != "" && !slices.ContainsFunc(v.Chains, func(s string) bool { return match(s, filter.Chain) }) {
			continue
		}
		if closeMatches {
			if v.ID == "" || v.ID == "." || v.ID == ".." || strings.ContainsAny(v.ID, "/\\") || m.api(ctx, "DELETE", "/connections/"+url.PathEscape(v.ID), nil, nil) != nil {
				return nil, errLive
			}
			closed++
		} else {
			list = append(list, v)
		}
	}
	if closeMatches {
		return object{"live": true, "closed": closed}, nil
	}
	return object{"live": true, "connections": list}, nil
}
