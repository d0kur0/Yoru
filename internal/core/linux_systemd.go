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
