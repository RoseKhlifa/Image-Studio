package updater

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"fmt"
	"strings"
)

// ErrBadSignature means no trusted key verified the manifest.
var ErrBadSignature = errors.New("update manifest signature is invalid")

// ParsePublicKeyPEM parses a PKIX "PUBLIC KEY" block holding a P-256 key.
func ParsePublicKeyPEM(data []byte) (*ecdsa.PublicKey, error) {
	block, _ := pem.Decode(data)
	if block == nil || block.Type != "PUBLIC KEY" {
		return nil, errors.New("expected a PEM \"PUBLIC KEY\" block")
	}
	key, err := x509.ParsePKIXPublicKey(block.Bytes)
	if err != nil {
		return nil, err
	}
	ecKey, ok := key.(*ecdsa.PublicKey)
	if !ok || ecKey.Curve != elliptic.P256() {
		return nil, errors.New("public key is not ECDSA P-256")
	}
	return ecKey, nil
}

// ParsePrivateKeyPEM parses a PKCS#8 "PRIVATE KEY" or SEC 1 "EC PRIVATE KEY"
// block holding a P-256 key.
func ParsePrivateKeyPEM(data []byte) (*ecdsa.PrivateKey, error) {
	block, _ := pem.Decode(data)
	if block == nil {
		return nil, errors.New("no PEM block found in private key")
	}
	var (
		key any
		err error
	)
	switch block.Type {
	case "PRIVATE KEY":
		key, err = x509.ParsePKCS8PrivateKey(block.Bytes)
	case "EC PRIVATE KEY":
		key, err = x509.ParseECPrivateKey(block.Bytes)
	default:
		return nil, fmt.Errorf("unsupported private key PEM type %q", block.Type)
	}
	if err != nil {
		return nil, err
	}
	ecKey, ok := key.(*ecdsa.PrivateKey)
	if !ok || ecKey.Curve != elliptic.P256() {
		return nil, errors.New("private key is not ECDSA P-256")
	}
	return ecKey, nil
}

// SignManifest signs SHA-256(data) and returns the base64 ASN.1 signature
// followed by a newline, which is the content of a ".sig" file.
func SignManifest(data []byte, key *ecdsa.PrivateKey) ([]byte, error) {
	digest := sha256.Sum256(data)
	sig, err := ecdsa.SignASN1(rand.Reader, key, digest[:])
	if err != nil {
		return nil, err
	}
	return []byte(base64.StdEncoding.EncodeToString(sig) + "\n"), nil
}

// VerifyManifest checks a ".sig" file against data with each trusted key.
func VerifyManifest(data, signature []byte, keys []*ecdsa.PublicKey) error {
	if len(keys) == 0 {
		return errors.New("no trusted update keys configured")
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(signature)))
	if err != nil || len(raw) == 0 {
		return ErrBadSignature
	}
	digest := sha256.Sum256(data)
	for _, key := range keys {
		if key != nil && ecdsa.VerifyASN1(key, digest[:], raw) {
			return nil
		}
	}
	return ErrBadSignature
}
