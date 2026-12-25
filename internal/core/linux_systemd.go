package core

import (
	"strconv"
	"strings"
)

const (
	linuxHelperService = "yoru-helper.service"
	linuxHelperDir     = "/usr/local/lib/yoru"
	linuxHelperBin     = "/usr/local/lib/yoru/yoru-helper"
	linuxHelperUnit    = "/etc/systemd/system/yoru-helper.service"
	linuxHelperSocket  = "/run/yoru-helper.sock"
)

func renderLinuxSystemdUnit(binaryPath string, uid uint32) []byte {
	escaped := strings.ReplaceAll(strings.ReplaceAll(binaryPath, `\`, `\\`), `"`, `\"`)
	return []byte(strings.Join([]string{
		"[Unit]",
		"Description=Yoru TUN Privileged Helper",
		"After=network.target",
		"",
		"[Service]",
		"Type=simple",
		`ExecStart="` + escaped + `" ` + privilegedDaemonFlag + " --uid " + strconv.FormatUint(uint64(uid), 10),
		"Restart=always",
		"RestartSec=2",
		"RuntimeDirectory=yoru",
		"",
		"[Install]",
		"WantedBy=multi-user.target",
		"",
	}, "\n"))
}

// linuxResolvedDomainArgs builds the `resolvectl domain <iface> ...` arguments:
// catch-all "~." plus explicit routing-only domains "~<domain>" for PROXY rules
// so corporate VPNs (Cisco / OpenConnect) cannot hijack AI/VPN domains.
func linuxResolvedDomainArgs(iface string, cfg Config) []string {
	args := []string{"domain", iface, "~."}
	for _, d := range proxyMatchDomains(cfg) {
		args = append(args, "~"+d)
	}
	return args
}

// resolvConfUsesLoopbackStub reports whether resolv.conf routes DNS through
// systemd-resolved's local stub listener (127.0.0.53 / 127.0.0.54). Corporate
// VPN scripts (vpnc-script / OpenConnect / Cisco AnyConnect) often replace the
// systemd-resolved symlink with a static file pointing directly at corporate
// DNS servers, bypassing resolvectl completely.
func resolvConfUsesLoopbackStub(data []byte) bool {
	hasStub := false
	for _, raw := range strings.Split(string(data), "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, ";") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 || fields[0] != "nameserver" {
			continue
		}
		if fields[1] == "127.0.0.53" || fields[1] == "127.0.0.54" {
			hasStub = true
		} else {
			return false
		}
	}
	return hasStub
}
