package core

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

type deviceInfo struct {
	RawID string
	OS    string
	Ver   string
	Model string
}

func sanitizeHeaderValue(value string, fallback string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(value) {
		if r >= 0x20 && r <= 0x7e {
			b.WriteRune(r)
			if b.Len() >= 64 {
				break
			}
		}
	}
	out := strings.TrimSpace(b.String())
	if out == "" {
		return fallback
	}
	return out
}

// hashHWID derives a deterministic 32-char lowercase hex identifier that
// satisfies Remnawave's /^[a-zA-Z0-9=-]{10,64}$/ rule without exposing the
// raw OS hardware UUID directly.
func hashHWID(raw string) string {
	sum := sha256.Sum256([]byte("yoru-hwid-v1:" + strings.TrimSpace(raw)))
	return hex.EncodeToString(sum[:16])
}

func fallbackDeviceID(dir string) string {
	if dir != "" {
		path := filepath.Join(dir, "device-id")
		if b, err := os.ReadFile(path); err == nil {
			if id := strings.TrimSpace(string(b)); len(id) >= 16 {
				return id
			}
		}
		var buf [16]byte
		if _, err := rand.Read(buf[:]); err == nil {
			id := hex.EncodeToString(buf[:])
			_ = atomicWrite(path, []byte(id+"\n"), 0600)
			return id
		}
	}
	host, _ := os.Hostname()
	return runtime.GOOS + "-" + runtime.GOARCH + "-" + host
}

func subscriptionDeviceHeaders(dir string) map[string]string {
	info := readPlatformDeviceInfo()
	rawID := strings.TrimSpace(info.RawID)
	if rawID == "" {
		rawID = fallbackDeviceID(dir)
	}
	headers := map[string]string{
		"x-hwid":         hashHWID(rawID),
		"x-device-os":    sanitizeHeaderValue(info.OS, runtime.GOOS),
		"x-ver-os":       sanitizeHeaderValue(info.Ver, runtime.GOARCH),
		"x-device-model": sanitizeHeaderValue(info.Model, runtime.GOARCH),
	}
	return headers
}
