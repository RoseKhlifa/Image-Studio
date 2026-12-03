package updater

import (
	"strings"
	"testing"
)

func intPtr(v int) *int { return &v }

func testManifest() *Manifest {
	return &Manifest{
		Schema:      SchemaVersion,
		Product:     Product,
		Channel:     ChannelStable,
		Version:     "1.4.0",
		Tag:         "v1.4.0",
		PubDate:     "2026-12-10T08:00:00Z",
		Notes:       "## 新功能\n\n- 在线更新",
		ReleasePage: "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v1.4.0",
		Mirrors: []string{
			"https://update.imagestudio.ink/image-studio/releases/v1.4.0/",
			"https://github.com/RoseKhlifa/Image-Studio/releases/download/v1.4.0/",
		},
		Files: map[string]File{
			FileWindowsInstaller: {Name: "image-studio-1.4.0-windows-installer.exe", Size: 100, SHA256: strings.Repeat("a", 64)},
			FileWindowsAMD64:     {Name: "image-studio-1.4.0-windows-amd64.exe", Size: 200, SHA256: strings.Repeat("b", 64)},
			FileAndroid:          {Name: "image-studio-1.4.0-android-release.apk", Size: 300, SHA256: strings.Repeat("c", 64), CertSHA256: strings.Repeat("d", 64)},
		},
	}
}

func TestManifestRoundTrip(t *testing.T) {
	data, err := testManifest().Marshal()
	if err != nil {
		t.Fatal(err)
	}
	m, err := ParseManifest(data)
	if err != nil {
		t.Fatal(err)
	}
	if m.Version != "1.4.0" || m.Files[FileAndroid].CertSHA256 != strings.Repeat("d", 64) {
		t.Fatalf("unexpected manifest after round trip: %+v", m)
	}
	urls, err := m.DownloadURLs(FileWindowsAMD64)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"https://update.imagestudio.ink/image-studio/releases/v1.4.0/image-studio-1.4.0-windows-amd64.exe",
		"https://github.com/RoseKhlifa/Image-Studio/releases/download/v1.4.0/image-studio-1.4.0-windows-amd64.exe",
	}
	if strings.Join(urls, "\n") != strings.Join(want, "\n") {
		t.Fatalf("DownloadURLs = %v, want %v", urls, want)
	}
}

func TestManifestToleratesUnknownFields(t *testing.T) {
	data, err := testManifest().Marshal()
	if err != nil {
		t.Fatal(err)
	}
	extended := strings.Replace(string(data), `"schema": 1,`, `"schema": 1, "futureField": {"x": 1},`, 1)
	if _, err := ParseManifest([]byte(extended)); err != nil {
		t.Fatalf("old clients must ignore new optional fields: %v", err)
	}
}

func TestManifestValidation(t *testing.T) {
	cases := map[string]func(m *Manifest){
		"schema":        func(m *Manifest) { m.Schema = 2 },
		"product":       func(m *Manifest) { m.Product = "other" },
		"channel":       func(m *Manifest) { m.Channel = "Stable!" },
		"version":       func(m *Manifest) { m.Version = "1.4" },
		"v prefix":      func(m *Manifest) { m.Version = "v1.4.0" },
		"tag mismatch":  func(m *Manifest) { m.Tag = "v1.4.1" },
		"pubDate":       func(m *Manifest) { m.PubDate = "yesterday" },
		"release page":  func(m *Manifest) { m.ReleasePage = "http://example.com/" },
		"minimum":       func(m *Manifest) { m.MinimumVersion = "abc" },
		"rollout high":  func(m *Manifest) { m.Rollout = intPtr(101) },
		"rollout low":   func(m *Manifest) { m.Rollout = intPtr(-1) },
		"disabled kind": func(m *Manifest) { m.DisabledKinds = []string{"Bad Kind"} },
		"no mirrors":    func(m *Manifest) { m.Mirrors = nil },
		"mirror slash":  func(m *Manifest) { m.Mirrors = []string{"https://example.com/dir"} },
		"mirror http":   func(m *Manifest) { m.Mirrors = []string{"http://example.com/"} },
		"mirror query":  func(m *Manifest) { m.Mirrors = []string{"https://example.com/?x=1/"} },
		"no files":      func(m *Manifest) { m.Files = nil },
		"file key":      func(m *Manifest) { m.Files["Bad Key"] = m.Files[FileAndroid] },
		"path traversal": func(m *Manifest) {
			m.Files[FileAndroid] = File{Name: "../evil.apk", Size: 1, SHA256: strings.Repeat("a", 64)}
		},
		"slash in name": func(m *Manifest) {
			m.Files[FileAndroid] = File{Name: "dir/evil.apk", Size: 1, SHA256: strings.Repeat("a", 64)}
		},
		"backslash": func(m *Manifest) {
			m.Files[FileAndroid] = File{Name: `dir\evil.apk`, Size: 1, SHA256: strings.Repeat("a", 64)}
		},
		"zero size": func(m *Manifest) {
			m.Files[FileAndroid] = File{Name: "a.apk", Size: 0, SHA256: strings.Repeat("a", 64)}
		},
		"upper sha": func(m *Manifest) {
			m.Files[FileAndroid] = File{Name: "a.apk", Size: 1, SHA256: strings.Repeat("A", 64)}
		},
		"short sha": func(m *Manifest) { m.Files[FileAndroid] = File{Name: "a.apk", Size: 1, SHA256: "abc"} },
		"cert sha": func(m *Manifest) {
			m.Files[FileAndroid] = File{Name: "a.apk", Size: 1, SHA256: strings.Repeat("a", 64), CertSHA256: "AB:CD"}
		},
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			m := testManifest()
			mutate(m)
			if err := m.Validate(); err == nil {
				t.Fatalf("Validate accepted a manifest with a bad %s", name)
			}
		})
	}
	m := testManifest()
	m.Mirrors = []string{"http://127.0.0.1:8080/releases/"}
	if err := m.Validate(); err != nil {
		t.Fatalf("loopback http mirrors are allowed for tests: %v", err)
	}
}
