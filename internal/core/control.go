package core

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type ControlInfo struct {
	PID       int       `json:"pid"`
	Port      int       `json:"port"`
	Token     string    `json:"token"`
	Version   string    `json:"version"`
	StartedAt time.Time `json:"startedAt"`
}

func ReadControl(dir string) (info ControlInfo, err error) {
	b, e := os.ReadFile(filepath.Join(dir, "control.json"))
	if e != nil {
		return info, e
	}
	if json.Unmarshal(b, &info) != nil || info.PID <= 0 || info.Port < 1 || info.Port > 65535 || len(info.Token) != 64 {
		return info, errInvalid
	}
	if _, err = hex.DecodeString(info.Token); err != nil {
		return info, errInvalid
	}
	return info, nil
}

// Serialize desktop startup with offline read-modify-write, even before discovery exists.
func LockControl(dir string) (*os.File, error) {
	return LockControlTimeout(dir, 0)
}

// LockControlTimeout retries only lock contention. Open and permission errors
// must reach the caller immediately.
func LockControlTimeout(dir string, timeout time.Duration) (*os.File, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(filepath.Join(dir, "control.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	deadline := time.Now().Add(timeout)
	for {
		err = lockControl(f)
		if err == nil {
			return f, nil
		}
		remaining := time.Until(deadline)
		if !controlBusy(err) || remaining <= 0 {
			f.Close()
			return nil, err
		}
		time.Sleep(min(25*time.Millisecond, remaining))
	}
}

type ControlServer struct {
	server *http.Server
	dir    string
	info   ControlInfo
}

func (m *Manager) StartControl(version string) (*ControlServer, error) {
	if info, err := ReadControl(m.dir); err == nil && ControlAlive(info.PID) {
		return nil, errors.New("control server already running")
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	var key [32]byte
	rand.Read(key[:])
	info := ControlInfo{os.Getpid(), ln.Addr().(*net.TCPAddr).Port, hex.EncodeToString(key[:]), version, time.Now().UTC()}
	b, _ := json.Marshal(info)
	if err = atomicWrite(filepath.Join(m.dir, "control.json"), b, 0600); err != nil {
		ln.Close()
		return nil, err
	}
	s := &ControlServer{dir: m.dir, info: info}
	s.server = &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		fail := func(code int, msg string) { w.WriteHeader(code); _ = json.NewEncoder(w).Encode(object{"error": msg}) }
		port := ":" + strconv.Itoa(info.Port)
		if (r.Host != "127.0.0.1"+port && r.Host != "localhost"+port) || len(r.Header.Values("Authorization")) != 1 || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+info.Token)) != 1 {
			fail(401, "unauthorized")
			return
		}
		data, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
		if e != nil {
			fail(413, "request too large")
			return
		}
		result, e := m.liveControl(r.Context(), info, r.Method, r.URL, data)
		if e != nil {
			code := 400
			if errors.Is(e, errRevision) {
				code = 409
			}
			fail(code, e.Error())
			return
		}
		_ = json.NewEncoder(w).Encode(result)
	}), ReadTimeout: 5 * time.Second, WriteTimeout: 50 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 16384}
	go s.server.Serve(ln)
	return s, nil
}
func (s *ControlServer) Close() {
	if s == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	if s.server.Shutdown(ctx) != nil {
		_ = s.server.Close()
	}
	if i, e := ReadControl(s.dir); e == nil && i.PID == os.Getpid() && i.Token == s.info.Token {
		_ = os.Remove(filepath.Join(s.dir, "control.json"))
	}
}

type object map[string]any

var (
	errInvalid  = errors.New("invalid request or configuration")
	errRevision = errors.New("revision conflict, read configuration again")
	errApply    = errors.New("could not apply configuration")
	errLive     = errors.New("running Yoru and Mihomo required")
)

func ControlReadOnly(method, path string) bool {
	return method == "GET" && (path == "/v1/status" || path == "/v1/servers" || path == "/v1/routing") || method == "POST" && path == "/v1/routing/match"
}

func OfflineControl(ctx context.Context, dir, method string, u *url.URL, data []byte, allowWrite bool) (map[string]any, error) {
	if !ControlReadOnly(method, u.Path) {
		if u.Path == "/v1/connections" || u.Path == "/v1/core/reload" {
			return nil, errLive
		}
		if !allowWrite {
			return nil, errors.New("Yoru не запущен. Запустите Yoru или передайте --offline")
		}
		lock, e := LockControlTimeout(dir, time.Second)
		if e != nil {
			return nil, errors.New("configuration busy")
		}
		defer lock.Close()
		info, e := ReadControl(dir)
		if !errors.Is(e, os.ErrNotExist) && (e != nil || ControlAlive(info.PID)) {
			return nil, errors.New("offline write refused: check running Yoru")
		}
	}
	file := filepath.Join(dir, "config.json")
	b, e := os.ReadFile(file)
	if e != nil {
		return nil, errors.New("cannot read config.json")
	}
	c, e := DecodeConfig(b)
	if e != nil {
		return nil, errInvalid
	}
	save := func(c Config) error {
		c.Revision++
		b, e := json.MarshalIndent(c, "", "  ")
		if e != nil || len(b) > maxConfigSize || ctx.Err() != nil || atomicWrite(file, b, 0600) != nil {
			return errApply
		}
		return nil
	}
	return configControl(c, controlState{}, method, u, data, save)
}

type controlState struct {
	pid                int
	version, lastError string
	running, pending   bool
}

func (m *Manager) liveControl(ctx context.Context, info ControlInfo, method string, u *url.URL, data []byte) (object, error) {
	switch method + " " + u.Path {
	case "GET /v1/connections", "DELETE /v1/connections":
		return m.controlConnections(ctx, method, u.Query(), data)
	case "POST /v1/core/reload":
		if m.ReloadConfig(ctx) != nil {
			return nil, errLive
		}
		return object{"live": true, "revision": m.Config().Revision}, nil
	}
	m.mu.Lock()
	state := controlState{pid: info.PID, version: info.Version, running: m.process != nil, pending: m.pendingTUN}
	if m.lastError != "" {
		state.lastError = "Yoru reported an error"
	}
	m.mu.Unlock()
	save := func(c Config) error {
		if m.SaveLive(ctx, c) != nil {
			if m.Config().Revision != c.Revision {
				return errRevision
			}
			return errApply
		}
		return nil
	}
	return configControl(m.Config(), state, method, u, data, save)
}

// Keep the offline CLI independent of Manager startup and the embedded core payload.
func configControl(c Config, state controlState, method string, u *url.URL, data []byte, save func(Config) error) (object, error) {
	out := object{"live": state.pid != 0, "revision": c.Revision}
	switch method + " " + u.Path {
	case "GET /v1/status":
		out["pid"], out["version"], out["running"], out["pendingTUN"], out["lastError"] = state.pid, state.version, state.running, state.pending, state.lastError
		out["mode"], out["defaultAction"], out["configSyncConfigured"] = c.Settings.Mode, c.DefaultAction, c.ConfigSyncURL != ""
		out["selectedServer"] = object{"id": c.Selected, "name": targetName(c, c.Selected)}
	case "GET /v1/servers":
		list := []object{}
		for _, s := range c.Servers {
			list = append(list, object{"id": s.ID, "name": controlServerName(s), "protocol": s.Protocol, "subscriptionId": s.Subscription, "selected": s.ID == c.Selected, "latencyMs": s.Latency})
		}
		out["servers"] = list
	case "GET /v1/routing":
		out["defaultAction"], out["items"] = c.DefaultAction, routingItems(c)
	case "POST /v1/routing/match":
		var q matchInput
		if !decodeInput(data, &q) || !traceRoute(c, q, out) {
			return nil, errInvalid
		}
	default:
		if !strings.HasPrefix(u.Path, "/v1/") {
			return nil, errInvalid
		}
		id, e := editRouting(&c, method, strings.TrimPrefix(u.EscapedPath(), "/v1/"), data)
		if e != nil {
			return nil, e
		}
		if c.Validate() != nil {
			return nil, errInvalid
		}
		if e := save(c); e != nil {
			return nil, e
		}
		out["id"], out["revision"] = id, c.Revision+1
	}
	return out, nil
}
