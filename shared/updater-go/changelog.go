package updater

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"time"
)

const (
	// MaxChangelogBytes bounds how much a client reads for a changelog. It is
	// larger than MaxManifestBytes because the file keeps the notes of every
	// release.
	MaxChangelogBytes = 4 << 20
	// maxBuiltChangelogBytes caps what the builder publishes, leaving room
	// below MaxChangelogBytes for a few more releases.
	maxBuiltChangelogBytes = 2 << 20

	// GitHubChangelogAsset is the changelog attached to each release.
	GitHubChangelogAsset = "update-changelog.json"
	// GitHubReleasesPage lists every release; it is the fallback link when a
	// release has no usable page URL.
	GitHubReleasesPage = "https://github.com/RoseKhlifa/Image-Studio/releases"
)

// Changelog is the signed release history of a channel: the notes of every
// published release, newest first. The exact bytes are signed; clients must
// verify the signature before calling ParseChangelog.
type Changelog struct {
	Schema   int                `json:"schema"`
	Product  string             `json:"product"`
	Channel  string             `json:"channel"`
	Releases []ChangelogRelease `json:"releases"`
}

// ChangelogRelease is one release in the history. Fields are always written,
// so clients in other languages can rely on the keys being present.
type ChangelogRelease struct {
	Version     string `json:"version"`
	Tag         string `json:"tag"`
	Title       string `json:"title"`
	PubDate     string `json:"pubDate"`
	Notes       string `json:"notes"`
	ReleasePage string `json:"releasePage"`
}

// GitHubRelease is the part of a GitHub release object the builder reads.
type GitHubRelease struct {
	TagName     string `json:"tag_name"`
	Name        string `json:"name"`
	Body        string `json:"body"`
	Draft       bool   `json:"draft"`
	Prerelease  bool   `json:"prerelease"`
	PublishedAt string `json:"published_at"`
	HTMLURL     string `json:"html_url"`
}

// BuildChangelog turns GitHub release objects into the changelog CI publishes.
// Drafts, prereleases and tags that are not a plain X.Y.Z version (most carry
// a "v", a few early ones do not) are left out; so is a release whose notes
// are too large for a client to accept. Only CI calls this, so the skips are
// reported on stderr.
func BuildChangelog(releases []GitHubRelease, channel string) (*Changelog, error) {
	if channel == "" {
		channel = ChannelStable
	}
	c := &Changelog{Schema: SchemaVersion, Product: Product, Channel: channel}
	seen := make(map[string]bool, len(releases))
	for _, release := range releases {
		if release.Draft || release.Prerelease {
			continue
		}
		tag := strings.TrimSpace(release.TagName)
		v, err := ParseVersion(tag)
		// Comparing with Core() rejects prerelease and build suffixes, zero
		// padding and a capital "V" in one go.
		if err != nil || !tagMatchesVersion(tag, v.Core()) {
			continue
		}
		version := v.Core()
		if seen[version] {
			continue
		}
		notes := strings.TrimSpace(strings.ReplaceAll(release.Body, "\r\n", "\n"))
		if len(notes) > maxNotesBytes {
			fmt.Fprintf(os.Stderr, "skip %s: release notes are larger than %d bytes\n", tag, maxNotesBytes)
			continue
		}
		pubDate := ""
		if published, err := time.Parse(time.RFC3339, strings.TrimSpace(release.PublishedAt)); err == nil {
			pubDate = published.UTC().Format(time.RFC3339)
		} else if strings.TrimSpace(release.PublishedAt) != "" {
			fmt.Fprintf(os.Stderr, "warning: %s has an unreadable published_at %q\n", tag, release.PublishedAt)
		}
		releasePage := strings.TrimSpace(release.HTMLURL)
		if validateHTTPSURL(releasePage) != nil {
			releasePage = GitHubReleasesPage + "/tag/" + tag
		}
		seen[version] = true
		c.Releases = append(c.Releases, ChangelogRelease{
			Version:     version,
			Tag:         tag,
			Title:       strings.TrimSpace(release.Name),
			PubDate:     pubDate,
			Notes:       notes,
			ReleasePage: releasePage,
		})
	}
	if len(c.Releases) == 0 {
		return nil, errors.New("no published release has a plain X.Y.Z tag")
	}
	sortChangelogReleases(c.Releases)
	// Keep the file small enough for every client by dropping the oldest
	// releases; they are the least interesting ones.
	for {
		data, err := c.Marshal()
		if err != nil {
			return nil, err
		}
		if len(data) <= maxBuiltChangelogBytes || len(c.Releases) == 1 {
			return c, nil
		}
		dropped := c.Releases[len(c.Releases)-1]
		c.Releases = c.Releases[:len(c.Releases)-1]
		fmt.Fprintf(os.Stderr, "drop %s: the changelog is larger than %d bytes\n", dropped.Tag, maxBuiltChangelogBytes)
	}
}

// ParseChangelog decodes changelog bytes for channel. It is deliberately
// lenient: a release a newer CI wrote in a way this client cannot use is
// dropped instead of failing the whole history. Verify the signature first.
func ParseChangelog(data []byte, channel string) (*Changelog, error) {
	if len(data) > MaxChangelogBytes {
		return nil, fmt.Errorf("changelog is larger than %d bytes", MaxChangelogBytes)
	}
	var c Changelog
	decoder := json.NewDecoder(bytes.NewReader(data))
	if err := decoder.Decode(&c); err != nil {
		return nil, fmt.Errorf("decode changelog: %w", err)
	}
	if c.Schema != SchemaVersion {
		return nil, fmt.Errorf("unsupported changelog schema %d", c.Schema)
	}
	if c.Product != Product {
		return nil, fmt.Errorf("changelog is for product %q, want %q", c.Product, Product)
	}
	if !fileKeyPattern.MatchString(c.Channel) {
		return nil, fmt.Errorf("invalid channel %q", c.Channel)
	}
	if channel != "" && c.Channel != channel {
		return nil, fmt.Errorf("changelog channel %q, want %q", c.Channel, channel)
	}
	kept := make([]ChangelogRelease, 0, len(c.Releases))
	seen := make(map[string]bool, len(c.Releases))
	for _, release := range c.Releases {
		if _, err := time.Parse(time.RFC3339, release.PubDate); err != nil {
			release.PubDate = ""
		}
		if validateHTTPSURL(release.ReleasePage) != nil {
			release.ReleasePage = GitHubReleasesPage
		}
		if release.validate() != nil || seen[release.Version] {
			continue
		}
		seen[release.Version] = true
		kept = append(kept, release)
	}
	if len(kept) == 0 {
		return nil, errors.New("changelog has no usable release")
	}
	sortChangelogReleases(kept)
	c.Releases = kept
	return &c, nil
}

// Marshal renders the changelog as indented JSON with a trailing newline.
func (c *Changelog) Marshal() ([]byte, error) {
	if err := c.Validate(); err != nil {
		return nil, err
	}
	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return nil, err
	}
	return append(data, '\n'), nil
}

// Validate checks every field a client relies on.
func (c *Changelog) Validate() error {
	if c.Schema != SchemaVersion {
		return fmt.Errorf("unsupported changelog schema %d", c.Schema)
	}
	if c.Product != Product {
		return fmt.Errorf("changelog is for product %q, want %q", c.Product, Product)
	}
	if !fileKeyPattern.MatchString(c.Channel) {
		return fmt.Errorf("invalid channel %q", c.Channel)
	}
	if len(c.Releases) == 0 {
		return errors.New("changelog has no releases")
	}
	for _, release := range c.Releases {
		if err := release.validate(); err != nil {
			return fmt.Errorf("release %q: %w", release.Version, err)
		}
	}
	return nil
}

// Newest returns the first release; Validate guarantees there is one.
func (c *Changelog) Newest() ChangelogRelease {
	if len(c.Releases) == 0 {
		return ChangelogRelease{}
	}
	return c.Releases[0]
}

func (r ChangelogRelease) validate() error {
	if _, err := ParseVersion(r.Version); err != nil {
		return fmt.Errorf("invalid version: %w", err)
	}
	if strings.HasPrefix(r.Version, "v") || strings.HasPrefix(r.Version, "V") {
		return fmt.Errorf("version %q must not start with v", r.Version)
	}
	if !tagMatchesVersion(r.Tag, r.Version) {
		return fmt.Errorf("tag %q does not match version %q", r.Tag, r.Version)
	}
	if len(r.Notes) > maxNotesBytes {
		return fmt.Errorf("release notes are larger than %d bytes", maxNotesBytes)
	}
	if r.PubDate != "" {
		if _, err := time.Parse(time.RFC3339, r.PubDate); err != nil {
			return fmt.Errorf("invalid pubDate %q: %w", r.PubDate, err)
		}
	}
	if err := validateHTTPSURL(r.ReleasePage); err != nil {
		return fmt.Errorf("invalid releasePage: %w", err)
	}
	return nil
}

// tagMatchesVersion reports whether tag names version: "v1.9.1" for most
// releases, "1.1.6" for the few early tags written without the "v".
func tagMatchesVersion(tag, version string) bool {
	return tag == "v"+version || tag == version
}

// sortChangelogReleases orders releases newest first.
func sortChangelogReleases(releases []ChangelogRelease) {
	sort.SliceStable(releases, func(i, j int) bool {
		a, _ := ParseVersion(releases[i].Version)
		b, _ := ParseVersion(releases[j].Version)
		return a.Compare(b) > 0
	})
}

// DefaultChangelogSources returns the R2 changelog first and the copy attached
// to the latest GitHub release as a fallback.
func DefaultChangelogSources(channel string) []Source {
	return []Source{
		{
			Name:         "r2",
			ManifestURL:  R2ManifestBase + channel + "/changelog.json",
			SignatureURL: R2ManifestBase + channel + "/changelog.json.sig",
		},
		{
			Name:         "github",
			ManifestURL:  GitHubLatestDownload + GitHubChangelogAsset,
			SignatureURL: GitHubLatestDownload + GitHubChangelogAsset + ".sig",
		},
	}
}

// FetchChangelog tries each source in order and returns the first changelog
// whose signature verifies and whose channel matches. The error only lists
// what went wrong per source; callers add the user-facing wording.
func (f *Fetcher) FetchChangelog(ctx context.Context, sources []Source) (*Changelog, error) {
	if len(sources) == 0 {
		return nil, errors.New("no changelog sources")
	}
	var errs []string
	for _, source := range sources {
		c, err := f.fetchChangelogOne(ctx, source)
		if err == nil {
			return c, nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		errs = append(errs, fmt.Sprintf("%s: %v", source.Name, err))
	}
	return nil, errors.New(strings.Join(errs, "；"))
}

func (f *Fetcher) fetchChangelogOne(ctx context.Context, source Source) (*Changelog, error) {
	raw, err := f.get(ctx, source.ManifestURL, MaxChangelogBytes)
	if err != nil {
		return nil, err
	}
	sig, err := f.get(ctx, source.SignatureURL, MaxSignatureBytes)
	if err != nil {
		return nil, err
	}
	if err := VerifyManifest(raw, sig, f.Keys); err != nil {
		return nil, err
	}
	return ParseChangelog(raw, f.Channel)
}
