package core

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

var (
	runtimeDNSPollInterval     = 1500 * time.Millisecond
	runtimeDNSDebounceDelay    = 600 * time.Millisecond
	runtimeDNSFollowUpDelay    = 2500 * time.Millisecond
	runtimeDNSPeriodicInterval = 10 * time.Second
)

func (m *Manager) adaptRuntime(c Config) Config {
	if m.runtimeAdapter != nil {
		return m.runtimeAdapter(c)
	}
	return adaptRuntimeConfig(c)
}

func (m *Manager) currentTunnelSignature() string {
	if m.tunnelSig != nil {
		return m.tunnelSig()
	}
	return networkTunnelSignature()
}

// Called under m.mu.
func (m *Manager) stopRuntimeDNSWatcherLocked() {
	if m.dnsWatchCancel != nil {
		m.dnsWatchCancel()
		m.dnsWatchCancel = nil
	}
}

// Called under m.mu after m.process starts.
func (m *Manager) startRuntimeDNSWatcherLocked(p Process, done <-chan struct{}) {
	m.stopRuntimeDNSWatcherLocked()
	if !m.dnsWatchEnabled {
		return
	}
	watchCtx, cancel := context.WithCancel(m.lifetime)
	m.dnsWatchCancel = cancel
	poll := runtimeDNSPollInterval
	debounce := runtimeDNSDebounceDelay
	followUp := runtimeDNSFollowUpDelay
	periodic := runtimeDNSPeriodicInterval
	lastSig := m.currentTunnelSignature()

	go func() {
		defer cancel()
		lastCheck := time.Now()
		var followUpAt time.Time
		ticker := time.NewTicker(poll)
		defer ticker.Stop()

		runSync := func() {
			ctx, stop := context.WithTimeout(watchCtx, 15*time.Second)
			defer stop()
			if _, err := m.syncRuntimeDNS(ctx); err != nil && watchCtx.Err() == nil {
				fmt.Fprintf(m.log, "[warning] Не удалось обновить DNS-интерфейсы после смены сети: %v\n", err)
			}
		}

		for {
			select {
			case <-done:
				return
			case <-watchCtx.Done():
				return
			case <-ticker.C:
			}
			m.mu.Lock()
			active := m.process == p && m.watchRuntimeDNS
			m.mu.Unlock()
			if !active {
				continue
			}

			sig := m.currentTunnelSignature()
			if sig != lastSig {
				lastSig = sig
				if debounce > 0 {
					timer := time.NewTimer(debounce)
					select {
					case <-done:
						timer.Stop()
						return
					case <-watchCtx.Done():
						timer.Stop()
						return
					case <-timer.C:
					}
				}
				runSync()
				lastCheck = time.Now()
				followUpAt = lastCheck.Add(followUp)
				continue
			}

			now := time.Now()
			if !followUpAt.IsZero() && !now.Before(followUpAt) {
				followUpAt = time.Time{}
				runSync()
				lastCheck = time.Now()
				continue
			}

			if periodic > 0 && now.Sub(lastCheck) >= periodic {
				lastCheck = now
				runSync()
			}
		}
	}()
}

// syncRuntimeDNS re-evaluates platform-adapted DNS resolvers (such as macOS
// Cisco utun interfaces) against the currently running core config and hot-reloads
// Mihomo without restarting TUN, mutating saved config, or changing Revision.
func (m *Manager) syncRuntimeDNS(ctx context.Context) (bool, error) {
	m.mu.Lock()
	if m.process == nil || len(m.applied) == 0 {
		m.mu.Unlock()
		return false, nil
	}
	p := m.process
	appliedBytes := append([]byte(nil), m.applied...)
	oldRuntimeBytes := append([]byte(nil), m.appliedRuntime...)
	adapter := m.runtimeAdapter
	m.mu.Unlock()

	var applied Config
	if err := json.Unmarshal(appliedBytes, &applied); err != nil {
		return false, err
	}
	if !needsRuntimeDNSAdaptation(applied) {
		return false, nil
	}
	if adapter == nil {
		adapter = adaptRuntimeConfig
	}
	nextRuntime := adapter(applied)
	nextRuntimeBytes := runtimeSnapshot(nextRuntime)
	if bytes.Equal(nextRuntimeBytes, oldRuntimeBytes) {
		return false, nil
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if m.process != p || !bytes.Equal(m.applied, appliedBytes) || !bytes.Equal(m.appliedRuntime, oldRuntimeBytes) {
		return false, nil
	}
	var before liveSettings
	if err := m.api(ctx, http.MethodGet, "/configs", nil, &before); err != nil {
		return false, err
	}
	var global struct {
		Now string `json:"now"`
	}
	if before.Mode == "global" {
		if err := m.api(ctx, http.MethodGet, "/proxies/GLOBAL", nil, &global); err != nil {
			return false, err
		}
	}
	addr := strings.TrimPrefix(m.endpoint, "http://")
	toDoc := func(cfg Config) (map[string]any, error) {
		data, err := cfg.YAML(addr, m.secret, before.MixedPort)
		if err != nil {
			return nil, err
		}
		var doc map[string]any
		err = yaml.Unmarshal(data, &doc)
		return doc, err
	}
	nextDoc, err := toDoc(nextRuntime)
	if err != nil {
		return false, err
	}
	tun := m.retainedTUN
	if tun == nil {
		var oldRuntime Config
		if len(oldRuntimeBytes) > 0 && json.Unmarshal(oldRuntimeBytes, &oldRuntime) == nil {
			if oldDoc, err := toDoc(oldRuntime); err == nil {
				if existing, ok := oldDoc["tun"].(map[string]any); ok {
					tun = existing
				}
			}
		}
		if tun == nil {
			tun, _ = nextDoc["tun"].(map[string]any)
		}
	}
	if tun != nil {
		nextDoc["tun"] = tun
	}
	payload, err := marshalMihomoYAML(nextDoc)
	if err != nil {
		return false, err
	}
	client := *m.client
	client.Timeout = 25 * time.Second
	if err := m.apiWithClient(ctx, &client, http.MethodPut, "/configs?force=false", map[string]string{"payload": string(payload)}, nil); err != nil {
		return false, err
	}
	if before.Mode == "global" && global.Now != "" {
		_ = m.api(ctx, http.MethodPut, "/proxies/GLOBAL", map[string]string{"name": global.Now}, nil)
	}
	m.appliedRuntime = nextRuntimeBytes
	m.retainedTUN = tun
	fmt.Fprintf(m.log, "[info] Обновлены DNS-интерфейсы ядра после изменения сетевых маршрутов\n")
	return true, nil
}
