package updater

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/pem"
	"strings"
	"testing"
)

func newTestKey(t *testing.T) *ecdsa.PrivateKey {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

func TestSignAndVerify(t *testing.T) {
	key := newTestKey(t)
	other := newTestKey(t)
	data, err := testManifest().Marshal()
	if err != nil {
		t.Fatal(err)
	}
	sig, err := SignManifest(data, key)
	if err != nil {
		t.Fatal(err)
	}
	if err := VerifyManifest(data, sig, []*ecdsa.PublicKey{&other.PublicKey, &key.PublicKey}); err != nil {
		t.Fatalf("signature from the second trusted key must verify: %v", err)
	}
	if err := VerifyManifest(data, sig, []*ecdsa.PublicKey{&other.PublicKey}); err != ErrBadSignature {
		t.Fatalf("untrusted key: got %v, want ErrBadSignature", err)
	}
	tampered := []byte(strings.Replace(string(data), "1.4.0", "1.4.1", 1))
	if err := VerifyManifest(tampered, sig, []*ecdsa.PublicKey{&key.PublicKey}); err != ErrBadSignature {
		t.Fatalf("tampered manifest: got %v, want ErrBadSignature", err)
	}
	if err := VerifyManifest(data, []byte("not base64!"), []*ecdsa.PublicKey{&key.PublicKey}); err != ErrBadSignature {
		t.Fatalf("garbage signature: got %v, want ErrBadSignature", err)
	}
	if err := VerifyManifest(data, sig, nil); err == nil {
		t.Fatal("verifying without keys must fail")
	}
}

func TestPEMParsing(t *testing.T) {
	key := newTestKey(t)
	pkcs8, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	sec1, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	pub, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		t.Fatal(err)
	}
	for _, block := range []*pem.Block{{Type: "PRIVATE KEY", Bytes: pkcs8}, {Type: "EC PRIVATE KEY", Bytes: sec1}} {
		parsed, err := ParsePrivateKeyPEM(pem.EncodeToMemory(block))
		if err != nil {
			t.Fatalf("%s: %v", block.Type, err)
		}
		if !parsed.Equal(key) {
			t.Fatalf("%s: parsed a different key", block.Type)
		}
	}
	parsedPub, err := ParsePublicKeyPEM(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: pub}))
	if err != nil {
		t.Fatal(err)
	}
	if !parsedPub.Equal(&key.PublicKey) {
		t.Fatal("parsed a different public key")
	}
	p384, err := ecdsa.GenerateKey(elliptic.P384(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	p384Pub, _ := x509.MarshalPKIXPublicKey(&p384.PublicKey)
	if _, err := ParsePublicKeyPEM(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: p384Pub})); err == nil {
		t.Fatal("P-384 keys must be rejected")
	}
}

func TestTrustedKeysParse(t *testing.T) {
	keys := TrustedKeys()
	if len(keys) != 2 {
		t.Fatalf("want main and backup keys, got %d", len(keys))
	}
	if keys[0].Equal(keys[1]) {
		t.Fatal("main and backup keys must differ")
	}
}
