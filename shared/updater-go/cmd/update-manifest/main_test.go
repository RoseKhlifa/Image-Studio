package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/pem"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"image-studio/shared/updater"
)

func writeKey(t *testing.T, dir string) (string, *ecdsa.PublicKey) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "key.pem")
	if err := os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}), 0o600); err != nil {
		t.Fatal(err)
	}
	pubDER, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "key.pub.pem"), pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: pubDER}), 0o644); err != nil {
		t.Fatal(err)
	}
	return path, &key.PublicKey
}

func buildSigned(t *testing.T, dir, version, keyPath string) (string, string) {
	t.Helper()
	assets := filepath.Join(dir, "assets-"+version)
	if err := os.MkdirAll(assets, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, pattern := range updater.AssetNamePatterns {
		name := strings.Replace(pattern, "%s", version, 1)
		if err := os.WriteFile(filepath.Join(assets, name), []byte("payload "+name), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	notes := filepath.Join(dir, "notes.md")
	if err := os.WriteFile(notes, []byte("## 更新内容\r\n- 修复\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	manifest := filepath.Join(dir, "manifest-"+version+".json")
	sig := manifest + ".sig"
	err := runBuild([]string{
		"--assets", assets, "--version", version, "--pub-date", "2026-12-10T08:00:00+08:00",
		"--release-page", "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v" + version,
		"--notes-file", notes, "--android-cert-sha256", "D8:9C:C1:57:89:2F:21:D2:71:09:64:F9:4A:F7:3F:64:45:2D:B8:1B:DB:76:24:94:9E:EF:3E:BD:B8:70:6A:F7",
		"--mirror", "https://update.imagestudio.ink/image-studio/releases/v" + version + "/",
		"--mirror", "https://github.com/RoseKhlifa/Image-Studio/releases/download/v" + version + "/",
		"--out", manifest,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := runSign([]string{"--in", manifest, "--out", sig, "--key-file", keyPath}); err != nil {
		t.Fatal(err)
	}
	return manifest, sig
}

func TestBuildSignVerify(t *testing.T) {
	dir := t.TempDir()
	keyPath, _ := writeKey(t, dir)
	manifestPath, sigPath := buildSigned(t, dir, "1.4.0", keyPath)

	data, err := os.ReadFile(manifestPath)
	if err != nil {
		t.Fatal(err)
	}
	m, err := updater.ParseManifest(data)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Files) != len(updater.AssetNamePatterns) {
		t.Fatalf("want every asset in the manifest, got %d", len(m.Files))
	}
	if m.PubDate != "2026-12-10T00:00:00Z" {
		t.Fatalf("pubDate must be normalised to UTC, got %q", m.PubDate)
	}
	if m.Notes != "## 更新内容\n- 修复" {
		t.Fatalf("notes must use LF line endings, got %q", m.Notes)
	}
	if got := m.Files[updater.FileAndroid].CertSHA256; got != "d89cc157892f21d2710964f94af73f64452db81bdb7624949eef3ebdb8706af7" {
		t.Fatalf("android cert not normalised: %q", got)
	}
	if m.Rollout != nil {
		t.Fatal("a 100% rollout must be omitted")
	}
	if err := runVerify([]string{"--in", manifestPath, "--sig", sigPath, "--pubkey", filepath.Join(dir, "key.pub.pem")}); err != nil {
		t.Fatalf("verify with the signing key: %v", err)
	}
	if err := runVerify([]string{"--in", manifestPath, "--sig", sigPath}); err == nil {
		t.Fatal("a test key must not pass verification against the built-in keys")
	}
}

func TestCompareDecision(t *testing.T) {
	dir := t.TempDir()
	keyPath, pub := writeKey(t, dir)
	keys := []*ecdsa.PublicKey{pub}
	manifestPath, sigPath := buildSigned(t, dir, "1.4.0", keyPath)

	cases := []struct {
		version  string
		manifest string
		sig      string
		want     string
	}{
		{"1.4.1", manifestPath, sigPath, "publish"},
		{"1.4.0", manifestPath, sigPath, "publish"},
		{"1.3.6", manifestPath, sigPath, "skip"},
		{"1.3.6", filepath.Join(dir, "missing.json"), filepath.Join(dir, "missing.json.sig"), "publish"},
		{"1.3.6", manifestPath, filepath.Join(dir, "missing.sig"), "publish"},
	}
	for _, tc := range cases {
		got, err := compareDecision(tc.version, tc.manifest, tc.sig, keys)
		if err != nil {
			t.Fatalf("%s vs %s: %v", tc.version, tc.manifest, err)
		}
		if got != tc.want {
			t.Fatalf("%s vs %s: got %s, want %s", tc.version, filepath.Base(tc.manifest), got, tc.want)
		}
	}
	if _, err := compareDecision("dev", manifestPath, sigPath, keys); err == nil {
		t.Fatal("an invalid version must be an error")
	}
}
