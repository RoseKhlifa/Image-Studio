// Command update-manifest builds, signs and verifies Image Studio update
// manifests and the release history (changelog). CI runs it when a release is
// published; see docs/release.md.
//
//	update-manifest build     --assets DIR --version 1.4.0 --pub-date ... --release-page URL --notes-file F --mirror URL... --out manifest.json
//	update-manifest changelog --releases github-releases.json [--channel stable] --out changelog.json
//	update-manifest sign      --in manifest.json --out manifest.json.sig --key-env IMAGE_STUDIO_UPDATE_SIGNING_KEY [--kind manifest|changelog]
//	update-manifest verify    --in manifest.json --sig manifest.json.sig [--kind manifest|changelog]
//	update-manifest compare   --version 1.4.0 --manifest current.json --sig current.json.sig
package main

import (
	"crypto/ecdsa"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"image-studio/shared/updater"
)

// Kinds of signed file this tool handles; --kind picks the one to parse.
const (
	kindManifest  = "manifest"
	kindChangelog = "changelog"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "build":
		err = runBuild(os.Args[2:])
	case "changelog":
		err = runChangelog(os.Args[2:])
	case "sign":
		err = runSign(os.Args[2:])
	case "verify":
		err = runVerify(os.Args[2:])
	case "compare":
		err = runCompare(os.Args[2:])
	default:
		usage()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "update-manifest:", err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, "usage: update-manifest build|changelog|sign|verify|compare [flags]")
}

type stringList []string

func (s *stringList) String() string     { return strings.Join(*s, ",") }
func (s *stringList) Set(v string) error { *s = append(*s, v); return nil }

func runBuild(args []string) error {
	fs := flag.NewFlagSet("build", flag.ContinueOnError)
	assets := fs.String("assets", "", "directory holding the release assets")
	version := fs.String("version", "", "release version, e.g. 1.4.0")
	channel := fs.String("channel", updater.ChannelStable, "release channel")
	pubDate := fs.String("pub-date", "", "publish time (RFC 3339)")
	releasePage := fs.String("release-page", "", "release page URL")
	notesFile := fs.String("notes-file", "", "markdown release notes")
	androidCert := fs.String("android-cert-sha256", "", "expected APK signing certificate SHA-256")
	minimumVersion := fs.String("minimum-version", "", "versions below this must update")
	rollout := fs.Int("rollout", 100, "staged rollout percentage")
	out := fs.String("out", "", "output manifest path")
	var mirrors, disabled stringList
	fs.Var(&mirrors, "mirror", "mirror base URL ending with / (repeatable, in priority order)")
	fs.Var(&disabled, "disable", "install kind to exclude from in-app updates (repeatable, * for all)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *assets == "" || *version == "" || *pubDate == "" || *releasePage == "" || *out == "" || len(mirrors) == 0 {
		return errors.New("build needs --assets, --version, --pub-date, --release-page, --mirror and --out")
	}
	v, err := updater.ParseVersion(*version)
	if err != nil {
		return err
	}
	published, err := time.Parse(time.RFC3339, strings.TrimSpace(*pubDate))
	if err != nil {
		return fmt.Errorf("--pub-date: %w", err)
	}
	notes := ""
	if *notesFile != "" {
		data, err := os.ReadFile(*notesFile)
		if err != nil {
			return err
		}
		notes = strings.TrimSpace(strings.ReplaceAll(string(data), "\r\n", "\n"))
	}
	cert := normalizeHex(*androidCert)

	m := &updater.Manifest{
		Schema:         updater.SchemaVersion,
		Product:        updater.Product,
		Channel:        *channel,
		Version:        v.String(),
		Tag:            "v" + v.String(),
		PubDate:        published.UTC().Format(time.RFC3339),
		Notes:          notes,
		ReleasePage:    *releasePage,
		MinimumVersion: *minimumVersion,
		DisabledKinds:  disabled,
		Mirrors:        mirrors,
		Files:          map[string]updater.File{},
	}
	if *rollout != 100 {
		m.Rollout = rollout
	}

	keys := make([]string, 0, len(updater.AssetNamePatterns))
	for key := range updater.AssetNamePatterns {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		name := fmt.Sprintf(updater.AssetNamePatterns[key], v.String())
		path := filepath.Join(*assets, name)
		info, err := os.Stat(path)
		if errors.Is(err, os.ErrNotExist) {
			fmt.Fprintf(os.Stderr, "skip %s: %s not found\n", key, name)
			continue
		}
		if err != nil {
			return err
		}
		sum, err := updater.HashFile(path)
		if err != nil {
			return err
		}
		file := updater.File{Name: name, Size: info.Size(), SHA256: sum}
		if key == updater.FileAndroid {
			file.CertSHA256 = cert
		}
		m.Files[key] = file
		fmt.Fprintf(os.Stderr, "add  %-18s %s (%d bytes)\n", key, name, info.Size())
	}

	data, err := m.Marshal()
	if err != nil {
		return err
	}
	return os.WriteFile(*out, data, 0o644)
}

// runChangelog builds the signed release history from the GitHub releases
// list CI dumps (an array of release objects, newest first or not).
func runChangelog(args []string) error {
	fs := flag.NewFlagSet("changelog", flag.ContinueOnError)
	releasesPath := fs.String("releases", "", "JSON array of GitHub release objects")
	channel := fs.String("channel", updater.ChannelStable, "release channel")
	out := fs.String("out", "", "output changelog path")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *releasesPath == "" || *out == "" {
		return errors.New("changelog needs --releases and --out")
	}
	raw, err := os.ReadFile(*releasesPath)
	if err != nil {
		return err
	}
	var releases []updater.GitHubRelease
	if err := json.Unmarshal(raw, &releases); err != nil {
		return fmt.Errorf("--releases: %w", err)
	}
	c, err := updater.BuildChangelog(releases, *channel)
	if err != nil {
		return err
	}
	data, err := c.Marshal()
	if err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "changelog %s: %d releases, newest %s (%d bytes)\n", c.Channel, len(c.Releases), c.Newest().Version, len(data))
	return os.WriteFile(*out, data, 0o644)
}

func runSign(args []string) error {
	fs := flag.NewFlagSet("sign", flag.ContinueOnError)
	in := fs.String("in", "", "manifest to sign")
	out := fs.String("out", "", "signature output path")
	keyEnv := fs.String("key-env", "", "environment variable holding the PEM private key")
	keyFile := fs.String("key-file", "", "file holding the PEM private key")
	kind := fs.String("kind", kindManifest, "file to sign: manifest or changelog")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *in == "" || *out == "" || (*keyEnv == "") == (*keyFile == "") {
		return errors.New("sign needs --in, --out and exactly one of --key-env / --key-file")
	}
	var pemData []byte
	if *keyEnv != "" {
		pemData = []byte(os.Getenv(*keyEnv))
		if len(pemData) == 0 {
			return fmt.Errorf("environment variable %s is empty", *keyEnv)
		}
	} else {
		data, err := os.ReadFile(*keyFile)
		if err != nil {
			return err
		}
		pemData = data
	}
	key, err := updater.ParsePrivateKeyPEM(pemData)
	if err != nil {
		return err
	}
	data, err := os.ReadFile(*in)
	if err != nil {
		return err
	}
	// Only sign a file that parses, so a broken manifest never ships.
	if err := parseSigned(data, *kind); err != nil {
		return err
	}
	sig, err := updater.SignManifest(data, key)
	if err != nil {
		return err
	}
	return os.WriteFile(*out, sig, 0o644)
}

func runVerify(args []string) error {
	fs := flag.NewFlagSet("verify", flag.ContinueOnError)
	in := fs.String("in", "", "manifest path")
	sigPath := fs.String("sig", "", "signature path")
	kind := fs.String("kind", kindManifest, "file to verify: manifest or changelog")
	var pubKeys stringList
	fs.Var(&pubKeys, "pubkey", "PEM public key file (repeatable; default: keys built into the client)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *in == "" || *sigPath == "" {
		return errors.New("verify needs --in and --sig")
	}
	keys, err := loadKeys(pubKeys)
	if err != nil {
		return err
	}
	data, err := os.ReadFile(*in)
	if err != nil {
		return err
	}
	sig, err := os.ReadFile(*sigPath)
	if err != nil {
		return err
	}
	if err := updater.VerifyManifest(data, sig, keys); err != nil {
		return err
	}
	switch *kind {
	case kindChangelog:
		c, err := updater.ParseChangelog(data, "")
		if err != nil {
			return err
		}
		fmt.Printf("verified changelog %s, %d releases, newest %s\n", c.Channel, len(c.Releases), c.Newest().Version)
	default:
		m, err := updater.ParseManifest(data)
		if err != nil {
			return err
		}
		fmt.Printf("verified %s %s (%s), %d files, %d mirrors\n", m.Product, m.Version, m.Channel, len(m.Files), len(m.Mirrors))
	}
	return nil
}

// parseSigned checks that data is the kind of file it claims to be.
func parseSigned(data []byte, kind string) error {
	switch kind {
	case kindManifest, "":
		_, err := updater.ParseManifest(data)
		return err
	case kindChangelog:
		_, err := updater.ParseChangelog(data, "")
		return err
	default:
		return fmt.Errorf("unknown --kind %q, want %s or %s", kind, kindManifest, kindChangelog)
	}
}

// runCompare prints "publish" when --version should replace the currently
// published manifest (--manifest/--sig, downloaded by the caller) and "skip"
// when that manifest already announces a newer release. A missing manifest
// file means nothing is published yet.
func runCompare(args []string) error {
	fs := flag.NewFlagSet("compare", flag.ContinueOnError)
	version := fs.String("version", "", "version about to be published")
	manifestPath := fs.String("manifest", "", "currently published manifest (may not exist)")
	sigPath := fs.String("sig", "", "signature of the currently published manifest")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *version == "" || *manifestPath == "" || *sigPath == "" {
		return errors.New("compare needs --version, --manifest and --sig")
	}
	decision, err := compareDecision(*version, *manifestPath, *sigPath, updater.TrustedKeys())
	if err != nil {
		return err
	}
	fmt.Println(decision)
	return nil
}

func compareDecision(version, manifestPath, sigPath string, keys []*ecdsa.PublicKey) (string, error) {
	next, err := updater.ParseVersion(version)
	if err != nil {
		return "", err
	}
	data, err := os.ReadFile(manifestPath)
	if errors.Is(err, os.ErrNotExist) {
		return "publish", nil
	}
	if err != nil {
		return "", err
	}
	sig, err := os.ReadFile(sigPath)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	if updater.VerifyManifest(data, sig, keys) != nil {
		fmt.Fprintln(os.Stderr, "warning: the published manifest does not verify; replacing it")
		return "publish", nil
	}
	current, err := updater.ParseManifest(data)
	if err != nil {
		fmt.Fprintln(os.Stderr, "warning: the published manifest is invalid; replacing it:", err)
		return "publish", nil
	}
	if next.Compare(current.ParsedVersion()) < 0 {
		fmt.Fprintf(os.Stderr, "published manifest already announces %s, newer than %s\n", current.Version, next)
		return "skip", nil
	}
	return "publish", nil
}

func loadKeys(paths []string) ([]*ecdsa.PublicKey, error) {
	if len(paths) == 0 {
		return updater.TrustedKeys(), nil
	}
	keys := make([]*ecdsa.PublicKey, 0, len(paths))
	for _, path := range paths {
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		key, err := updater.ParsePublicKeyPEM(data)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		keys = append(keys, key)
	}
	return keys, nil
}

func normalizeHex(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	return strings.NewReplacer(":", "", " ", "", "\r", "", "\n", "").Replace(value)
}
