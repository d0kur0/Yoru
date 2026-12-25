//go:build darwin

package core

import "testing"

func TestParseIOPlatformUUID(t *testing.T) {
	sample := `+-o Root  <class IORegistryEntry, id 0x100000100, retain 30>
    "IOPlatformSerialNumber" = "C02XXXXXX"
    "IOPlatformUUID" = "A1B2C3D4-E5F6-7890-ABCD-EF1234567890"
`
	if got := parseIOPlatformUUID(sample); got != "A1B2C3D4-E5F6-7890-ABCD-EF1234567890" {
		t.Fatalf("got %q", got)
	}
}
