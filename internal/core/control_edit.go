package core

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"slices"
	"strings"
)

func decodeInput(b []byte, v any) bool {
	b = bytes.TrimSpace(b)
	if len(b) == 0 || b[0] != '{' {
		return false
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	return d.Decode(v) == nil && d.Decode(new(any)) == io.EOF
}

type placement struct {
	Before   string
	After    string
	Position string
}

func (p placement) place(c *Config, ref RouteRef) error {
	if p == (placement{}) {
		return nil
	}
	if p.Before != "" && p.After != "" || p.Position != "" && (p.Before != "" || p.After != "") {
		return errInvalid
	}
	order := slices.DeleteFunc(c.RouteOrder, func(x RouteRef) bool { return x == ref })
	index := -1
	switch p.Position {
	case "top":
		index = 0
	case "bottom":
		index = len(order)
	case "":
		anchor := p.Before + p.After
		for i, x := range order {
			if x.ID == anchor || x.Kind+":"+x.ID == anchor {
				if index >= 0 {
					return errors.New("ambiguous anchor, use kind:id")
				}
				index = i
				if p.After != "" {
					index++
				}
			}
		}
	default:
		return errInvalid
	}
	if index < 0 {
		return errors.New("anchor not found")
	}
	c.RouteOrder = slices.Insert(order, index, ref)
	return nil
}
func resolve(items map[string]string, key string) (string, error) {
	if _, ok := items[key]; ok {
		return key, nil
	}
	return resolveName(items, key)
}

func resolveName(items map[string]string, key string) (string, error) {
	ids := []string{}
	for id, name := range items {
		if strings.EqualFold(name, key) {
			ids = append(ids, id)
		}
	}
	if len(ids) == 1 {
		return ids[0], nil
	}
	if len(ids) == 0 {
		return "", errors.New("ID or name not found")
	}
	slices.Sort(ids)
	return "", errors.New("ambiguous name, matching IDs: " + strings.Join(ids, ", "))
}
func editRouting(c *Config, method, path string, b []byte) (string, error) {
	if len(b) == 0 {
		b = []byte("{}")
	}
	var fields map[string]json.RawMessage
	if !decodeInput(b, &fields) {
		return "", errInvalid
	}
	if rev, ok := fields["revision"]; ok {
		var n uint64
		if string(rev) == "null" || json.Unmarshal(rev, &n) != nil {
			return "", errInvalid
		}
		if n != c.Revision {
			return "", errRevision
		}
		delete(fields, "revision")
	}
	if method == "POST" && path == "servers/select" {
		var q struct {
			ID, Name string
			Revision uint64
		}
		if !decodeInput(b, &q) || (q.ID == "") == (q.Name == "") {
			return "", errInvalid
		}
		names := map[string]string{}
		for _, s := range c.Servers {
			names[s.ID] = controlServerName(s)
		}
		lookup := resolve
		if q.Name != "" {
			lookup = resolveName
		}
		id, e := lookup(names, q.ID+q.Name)
		if e != nil {
			return "", e
		}
		c.Selected = id
		return id, nil
	}
	if method == "POST" && path == "routing/reorder" {
		var q struct {
			RouteOrder []RouteRef
			Revision   uint64
		}
		if !decodeInput(b, &q) || q.RouteOrder == nil || len(q.RouteOrder) != len(c.RouteOrder) {
			return "", errInvalid
		}
		remaining := map[RouteRef]bool{}
		for _, r := range c.RouteOrder {
			remaining[r] = true
		}
		for _, r := range q.RouteOrder {
			if !remaining[r] {
				return "", errInvalid
			}
			delete(remaining, r)
		}
		c.RouteOrder = q.RouteOrder
		return "", nil
	}
	resource, key, hasID := strings.Cut(path, "/")
	if resource != "rules" && resource != "sets" {
		return "", errInvalid
	}
	items := resource == "sets" && strings.HasSuffix(key, "/items")
	if items {
		key = strings.TrimSuffix(key, "/items")
	}
	create := !hasID && method == "POST"
	if !create && (key == "" || strings.Contains(key, "/") || items && method != "POST" || !items && method != "DELETE" && method != "PATCH") {
		return "", errInvalid
	}
	key, err := url.PathUnescape(key)
	if err != nil {
		return "", errInvalid
	}
	ref := RouteRef{Kind: strings.TrimSuffix(resource, "s"), ID: key}
	if create {
		ref.ID = rand.Text()
		c.RouteOrder = append(c.RouteOrder, ref)
	} else if resource == "sets" {
		names := map[string]string{}
		for _, s := range c.Sets {
			names[s.ID] = s.Name
		}
		id, e := resolve(names, key)
		if e != nil {
			return "", e
		}
		ref.ID = id
	}
	if !slices.Contains(c.RouteOrder, ref) {
		return "", errors.New("route not found")
	}
	if method == "DELETE" {
		if len(fields) != 0 {
			return "", errInvalid
		}
		c.RouteOrder = slices.DeleteFunc(c.RouteOrder, func(r RouteRef) bool { return r == ref })
		if resource == "sets" {
			c.Sets = slices.DeleteFunc(c.Sets, func(s RouteSet) bool { return s.ID == ref.ID })
		} else {
			c.Rules = slices.DeleteFunc(c.Rules, func(r Rule) bool { return r.ID == ref.ID })
		}
		return ref.ID, nil
	}
	if items {
		for i := range c.Sets {
			if c.Sets[i].ID == ref.ID {
				return ref.ID, changeItems(&c.Sets[i], b)
			}
		}
		return "", errInvalid
	}
	var p placement
	for name, dst := range map[string]*string{"position": &p.Position, "before": &p.Before, "after": &p.After} {
		if raw, ok := fields[name]; ok {
			if json.Unmarshal(raw, dst) != nil || *dst == "" {
				return "", errInvalid
			}
			delete(fields, name)
		}
	}
	if len(fields) == 0 && p == (placement{}) {
		return "", errInvalid
	}
	if e := p.place(c, ref); e != nil {
		return "", e
	}
	for k := range fields {
		if strings.EqualFold(k, "id") {
			return "", errInvalid
		}
	}
	if resource == "rules" {
		if create {
			c.Rules = append(c.Rules, Rule{ID: ref.ID})
		}
		i := slices.IndexFunc(c.Rules, func(r Rule) bool { return r.ID == ref.ID })
		patch, _ := json.Marshal(fields)
		if i < 0 || !decodeInput(patch, &c.Rules[i]) {
			return "", errInvalid
		}
	} else {
		if create {
			c.Sets = append(c.Sets, RouteSet{ID: ref.ID, Enabled: true, Action: "DIRECT"})
		}
		if dns, ok := fields["dnsServers"]; ok {
			fields["resolvers"] = dns
			delete(fields, "dnsServers")
		}
		patch, _ := json.Marshal(fields)
		i := slices.IndexFunc(c.Sets, func(s RouteSet) bool { return s.ID == ref.ID })
		if i < 0 || !decodeInput(patch, &c.Sets[i]) {
			return "", errInvalid
		}
	}
	return ref.ID, nil
}
func changeItems(s *RouteSet, b []byte) error {
	var q struct {
		Op                                  string
		Domains, Keywords, Processes, CIDRs []string
		Revision                            uint64
	}
	if !decodeInput(b, &q) || q.Op != "add" && q.Op != "remove" || len(q.Domains)+len(q.Keywords)+len(q.Processes)+len(q.CIDRs) == 0 {
		return errInvalid
	}
	update := func(dst *[]string, values []string) {
		if len(values) == 0 {
			return
		}
		keys := map[string]bool{}
		for _, v := range values {
			keys[strings.ToLower(v)] = true
		}
		if q.Op == "remove" {
			*dst = slices.DeleteFunc(*dst, func(v string) bool { return keys[strings.ToLower(v)] })
			return
		}
		for _, v := range *dst {
			delete(keys, strings.ToLower(v))
		}
		for _, v := range values {
			key := strings.ToLower(v)
			if keys[key] {
				*dst = append(*dst, v)
				delete(keys, key)
			}
		}
	}
	update(&s.Domains, q.Domains)
	update(&s.Keywords, q.Keywords)
	update(&s.Processes, q.Processes)
	update(&s.CIDRs, q.CIDRs)
	return nil
}
