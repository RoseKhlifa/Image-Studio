package updater

import (
	"crypto/ecdsa"
	"fmt"
)

// The private halves of these keys never enter the repository. The main key
// signs every release in CI (secret IMAGE_STUDIO_UPDATE_SIGNING_KEY); the
// backup key is kept offline and is only used if the main key is lost or
// leaked. See docs/release.md.
const (
	trustedMainKeyPEM = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPFSkLAgJERfuY5mSZeu2HpJfo61Z
kQG0DkQgyC/CtolPu2D26doM00/9FeZoYYhNGyMCcMQxs7Sz2Omj82Mx1Q==
-----END PUBLIC KEY-----
`
	trustedBackupKeyPEM = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEZYk8O8yXcSlcjOI+VU6KmjxsUidM
38SnLreeGuI9faeIHstBZa+EFUB/HZuF3SzdTMg6Yw+N47EMsJlBZidWgw==
-----END PUBLIC KEY-----
`
)

var trustedKeys = mustParseTrustedKeys(trustedMainKeyPEM, trustedBackupKeyPEM)

// TrustedKeys returns the public keys clients accept for update manifests.
func TrustedKeys() []*ecdsa.PublicKey {
	out := make([]*ecdsa.PublicKey, len(trustedKeys))
	copy(out, trustedKeys)
	return out
}

func mustParseTrustedKeys(pems ...string) []*ecdsa.PublicKey {
	keys := make([]*ecdsa.PublicKey, 0, len(pems))
	for i, p := range pems {
		key, err := ParsePublicKeyPEM([]byte(p))
		if err != nil {
			panic(fmt.Sprintf("trusted update key %d: %v", i, err))
		}
		keys = append(keys, key)
	}
	return keys
}
