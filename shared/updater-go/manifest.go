package updater

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const (
	// SchemaVersion is the only manifest schema this package understands.
	// New optional fields may be added without bumping it; old clients ignore
	// unknown fields.
	SchemaVersion = 1
	// Product identifies Image Studio manifests.
	Product = "image-studio"
	// ChannelStable is the only release channel for now.
	ChannelStable = "stable"

	// MaxManifestBytes bounds how much a client reads for a manifest.
	MaxManifestBytes = 1 << 20
	// MaxSignatureBytes bounds how much a client reads for a signature file.
	MaxSignatureBytes = 4 << 10
	maxFileSize       = 2 << 30
	maxNotesBytes     = 256 << 10
)

// File keys used in Manifest.Files. Each key maps to one release asset.
const (
	FileWindowsInstaller = "windows-installer"
	FileWindowsAMD64     = "windows-amd64"
	FileWindowsARM64     = "windows-arm64"
	FileMacOSUniversal   = "macos-universal"
	FileLinuxAMD64       = "linux-amd64"
	FileLinuxARM64       = "linux-arm64"
	FileAndroid          = "android"
)

// AssetNamePatterns maps each file key to its release asset name; %s is the
// release version without the "v" prefix.
var AssetNamePatterns = map[string]string{
	FileWindowsInstaller: "image-studio-%s-windows-installer.exe",
	FileWindowsAMD64:     "image-studio-%s-windows-amd64.exe",
	FileWindowsARM64:     "image-studio-%s-windows-arm64.exe",
	FileMacOSUniversal:   "image-studio-%s-macos-universal.zip",
	FileLinuxAMD64:       "image-studio-%s-linux-amd64.tar.gz",
	FileLinuxARM64:       "image-studio-%s-linux-arm64.tar.gz",
	FileAndroid:          "image-studio-%s-android-release.apk",
}

// Manifest describes the latest release on a channel. The exact bytes are
// signed; clients must verify the signature before calling ParseManifest.
type Manifest struct {
	Schema         int             `json:"schema"`
	Product        string          `json:"product"`
	Channel        string          `json:"channel"`
	Version        string          `json:"version"`
	Tag            string          `json:"tag"`
	PubDate        string          `json:"pubDate"`
	Notes          string          `json:"notes"`
	ReleasePage    string          `json:"releasePage"`
	MinimumVersion string          `json:"minimumVersion,omitempty"`
	Rollout        *int            `json:"rollout,omitempty"`
	DisabledKinds  []string        `json:"disabledKinds,omitempty"`
	Mirrors        []string        `json:"mirrors"`
	Files          map[string]File `json:"files"`
}

// File is one downloadable release asset.
type File struct {
	Name   string `json:"name"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
	// CertSHA256 is the expected APK signing certificate (Android only).
	CertSHA256 string `json:"certSha256,omitempty"`
}

var (
	assetNamePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$`)
	sha256Pattern    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	fileKeyPattern   = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
)

// ParseManifest decodes and validates manifest bytes.
func ParseManifest(data []byte) (*Manifest, error) {
	if len(data) > MaxManifestBytes {
		return nil, fmt.Errorf("manifest is larger than %d bytes", MaxManifestBytes)
	}
	var m Manifest
	decoder := json.NewDecoder(bytes.NewReader(data))
	if err := decoder.Decode(&m); err != nil {
		return nil, fmt.Errorf("decode manifest: %w", err)
	}
	if err := m.Validate(); err != nil {
		return nil, err
	}
	return &m, nil
}

// Marshal renders the manifest as indented JSON with a trailing newline.
func (m *Manifest) Marshal() ([]byte, error) {
	if err := m.Validate(); err != nil {
		return nil, err
	}
	data, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return nil, err
	}
	return append(data, '\n'), nil
}

// Validate checks every field a client relies on.
func (m *Manifest) Validate() error {
	if m.Schema != SchemaVersion {
		return fmt.Errorf("unsupported manifest schema %d", m.Schema)
	}
	if m.Product != Product {
		return fmt.Errorf("manifest is for product %q, want %q", m.Product, Product)
	}
	if !fileKeyPattern.MatchString(m.Channel) {
		return fmt.Errorf("invalid channel %q", m.Channel)
	}
	version, err := ParseVersion(m.Version)
	if err != nil {
		return fmt.Errorf("invalid version: %w", err)
	}
	if strings.HasPrefix(m.Version, "v") || strings.HasPrefix(m.Version, "V") {
		return fmt.Errorf("version %q must not start with v", m.Version)
	}
	if m.Tag != "v"+version.String() {
		return fmt.Errorf("tag %q does not match version %q", m.Tag, m.Version)
	}
	if _, err := time.Parse(time.RFC3339, m.PubDate); err != nil {
		return fmt.Errorf("invalid pubDate %q: %w", m.PubDate, err)
	}
	if len(m.Notes) > maxNotesBytes {
		return fmt.Errorf("release notes are larger than %d bytes", maxNotesBytes)
	}
	if err := validateHTTPSURL(m.ReleasePage); err != nil {
		return fmt.Errorf("invalid releasePage: %w", err)
	}
	if m.MinimumVersion != "" {
		if _, err := ParseVersion(m.MinimumVersion); err != nil {
			return fmt.Errorf("invalid minimumVersion: %w", err)
		}
	}
	if m.Rollout != nil && (*m.Rollout < 0 || *m.Rollout > 100) {
		return fmt.Errorf("rollout %d is outside 0-100", *m.Rollout)
	}
	for _, kind := range m.DisabledKinds {
		if kind != "*" && !fileKeyPattern.MatchString(kind) {
			return fmt.Errorf("invalid disabled kind %q", kind)
		}
	}
	if len(m.Mirrors) == 0 {
		return fmt.Errorf("manifest has no mirrors")
	}
	for _, mirror := range m.Mirrors {
		if !strings.HasSuffix(mirror, "/") {
			return fmt.Errorf("mirror %q must end with /", mirror)
		}
		if err := validateHTTPSURL(mirror); err != nil {
			return fmt.Errorf("invalid mirror: %w", err)
		}
	}
	if len(m.Files) == 0 {
		return fmt.Errorf("manifest has no files")
	}
	for key, file := range m.Files {
		if !fileKeyPattern.MatchString(key) {
			return fmt.Errorf("invalid file key %q", key)
		}
		if err := file.validate(); err != nil {
			return fmt.Errorf("file %q: %w", key, err)
		}
	}
	return nil
}

func (f File) validate() error {
	if !assetNamePattern.MatchString(f.Name) || strings.Contains(f.Name, "..") {
		return fmt.Errorf("invalid name %q", f.Name)
	}
	if f.Size <= 0 || f.Size > maxFileSize {
		return fmt.Errorf("invalid size %d", f.Size)
	}
	if !sha256Pattern.MatchString(f.SHA256) {
		return fmt.Errorf("invalid sha256 %q", f.SHA256)
	}
	if f.CertSHA256 != "" && !sha256Pattern.MatchString(f.CertSHA256) {
		return fmt.Errorf("invalid certSha256 %q", f.CertSHA256)
	}
	return nil
}

// ParsedVersion returns the manifest version; Validate guarantees it parses.
func (m *Manifest) ParsedVersion() Version {
	v, _ := ParseVersion(m.Version)
	return v
}

// DownloadURLs returns the asset URL on every mirror, in mirror order.
func (m *Manifest) DownloadURLs(fileKey string) ([]string, error) {
	file, ok := m.Files[fileKey]
	if !ok {
		return nil, fmt.Errorf("manifest has no %q file", fileKey)
	}
	urls := make([]string, 0, len(m.Mirrors))
	for _, mirror := range m.Mirrors {
		urls = append(urls, mirror+url.PathEscape(file.Name))
	}
	return urls, nil
}

// KindDisabled reports whether in-app installs are switched off for kind.
func (m *Manifest) KindDisabled(kind string) bool {
	for _, disabled := range m.DisabledKinds {
		if disabled == "*" || disabled == kind {
			return true
		}
	}
	return false
}

// validateHTTPSURL accepts https URLs, plus http on loopback hosts so tests
// can use httptest servers.
func validateHTTPSURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return err
	}
	if u.Host == "" || u.User != nil || u.Fragment != "" || u.RawQuery != "" {
		return fmt.Errorf("%q is not a plain absolute URL", raw)
	}
	switch u.Scheme {
	case "https":
		return nil
	case "http":
		if isLoopbackHost(u.Hostname()) {
			return nil
		}
	}
	return fmt.Errorf("%q must use https", raw)
}

func isLoopbackHost(host string) bool {
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
