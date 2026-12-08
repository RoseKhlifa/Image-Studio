package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/json"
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

func writeReleasesFile(t *testing.T, dir, name string, releases []updater.GitHubRelease) string {
	t.Helper()
	data, err := json.Marshal(releases)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestChangelogBuildSignVerify(t *testing.T) {
	dir := t.TempDir()
	keyPath, _ := writeKey(t, dir)
	pub := filepath.Join(dir, "key.pub.pem")
	releasesPath := writeReleasesFile(t, dir, "releases.json", []updater.GitHubRelease{
		{
			TagName:     "v1.9.0",
			Name:        "v1.9.0 — 快捷操作",
			Body:        "## 更新内容\r\n\r\n- 队列\r\n",
			PublishedAt: "2026-12-07T10:00:00+08:00",
			HTMLURL:     "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v1.9.0",
		},
		{
			TagName:     "v1.9.1",
			Name:        "v1.9.1 — 一键清空提示词",
			Body:        "## 更新内容\r\n\r\n- 清空提示词\r\n",
			PublishedAt: "2026-12-08T02:56:12Z",
			HTMLURL:     "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v1.9.1",
		},
		{TagName: "v2.0.0", Name: "draft", Draft: true},
		{TagName: "v2.1.0", Name: "beta", Prerelease: true},
		{TagName: "nightly", Name: "nightly"},
	})

	out := filepath.Join(dir, "update-changelog.json")
	if err := runChangelog([]string{"--releases", releasesPath, "--out", out}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	c, err := updater.ParseChangelog(data, updater.ChannelStable)
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Releases) != 2 || c.Releases[0].Version != "1.9.1" || c.Releases[1].Version != "1.9.0" {
		t.Fatalf("want 1.9.1 and 1.9.0 newest first, got %+v", c.Releases)
	}
	if c.Releases[0].Tag != "v1.9.1" || c.Releases[0].Title != "v1.9.1 — 一键清空提示词" {
		t.Fatalf("unexpected newest release: %+v", c.Releases[0])
	}
	if c.Releases[0].Notes != "## 更新内容\n\n- 清空提示词" {
		t.Fatalf("notes must use LF line endings, got %q", c.Releases[0].Notes)
	}
	if c.Releases[1].PubDate != "2026-12-07T02:00:00Z" {
		t.Fatalf("pubDate must be normalised to UTC, got %q", c.Releases[1].PubDate)
	}

	sig := out + ".sig"
	if err := runSign([]string{"--in", out, "--out", sig, "--key-file", keyPath, "--kind", "changelog"}); err != nil {
		t.Fatal(err)
	}
	if err := runVerify([]string{"--in", out, "--sig", sig, "--pubkey", pub, "--kind", "changelog"}); err != nil {
		t.Fatalf("verify the changelog: %v", err)
	}
	if err := runVerify([]string{"--in", out, "--sig", sig, "--kind", "changelog"}); err == nil {
		t.Fatal("a test key must not pass verification against the built-in keys")
	}
	// --kind defaults to manifest, so the changelog must not parse.
	if err := runVerify([]string{"--in", out, "--sig", sig, "--pubkey", pub}); err == nil {
		t.Fatal("a changelog must not verify as a manifest")
	}
	if err := runSign([]string{"--in", out, "--out", filepath.Join(dir, "wrong.sig"), "--key-file", keyPath}); err == nil {
		t.Fatal("signing a changelog as a manifest must fail")
	}
	if err := runSign([]string{"--in", out, "--out", filepath.Join(dir, "wrong.sig"), "--key-file", keyPath, "--kind", "other"}); err == nil {
		t.Fatal("an unknown --kind must fail")
	}

	manifestPath, manifestSig := buildSigned(t, dir, "1.9.1", keyPath)
	if err := runVerify([]string{"--in", manifestPath, "--sig", manifestSig, "--pubkey", pub, "--kind", "changelog"}); err == nil {
		t.Fatal("a manifest must not verify as a changelog")
	}
	if err := runVerify([]string{"--in", manifestPath, "--sig", manifestSig, "--pubkey", pub}); err != nil {
		t.Fatalf("the manifest path must keep working: %v", err)
	}
}

func TestChangelogHonoursChannelAndRejectsBadInput(t *testing.T) {
	dir := t.TempDir()
	releasesPath := writeReleasesFile(t, dir, "releases.json", []updater.GitHubRelease{
		{TagName: "v1.9.1", Name: "v1.9.1", HTMLURL: "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v1.9.1"},
	})
	out := filepath.Join(dir, "changelog.json")
	if err := runChangelog([]string{"--releases", releasesPath, "--channel", "beta", "--out", out}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	c, err := updater.ParseChangelog(data, "beta")
	if err != nil {
		t.Fatal(err)
	}
	if c.Channel != "beta" {
		t.Fatalf("channel = %q", c.Channel)
	}
	if _, err := updater.ParseChangelog(data, updater.ChannelStable); err == nil {
		t.Fatal("a beta changelog must not parse as stable")
	}

	if err := runChangelog([]string{"--out", out}); err == nil {
		t.Fatal("changelog needs --releases")
	}
	if err := runChangelog([]string{"--releases", releasesPath}); err == nil {
		t.Fatal("changelog needs --out")
	}
	if err := runChangelog([]string{"--releases", filepath.Join(dir, "missing.json"), "--out", out}); err == nil {
		t.Fatal("a missing releases file must be an error")
	}
	broken := filepath.Join(dir, "broken.json")
	if err := os.WriteFile(broken, []byte("{not json"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := runChangelog([]string{"--releases", broken, "--out", out}); err == nil {
		t.Fatal("broken JSON must be an error")
	}
	empty := writeReleasesFile(t, dir, "empty.json", nil)
	if err := runChangelog([]string{"--releases", empty, "--out", out}); err == nil {
		t.Fatal("a release list without a usable release must be an error")
	}
}
