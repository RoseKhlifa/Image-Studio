package updater

import (
	"context"
	"crypto/ecdsa"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
)

const (
	// R2ManifestBase is where CI publishes signed manifests (Cloudflare R2).
	R2ManifestBase = "https://update.imagestudio.ink/image-studio/"
	// GitHubLatestDownload serves assets of the latest published release.
	GitHubLatestDownload = "https://github.com/RoseKhlifa/Image-Studio/releases/latest/download/"
	// GitHubManifestAsset is the manifest file attached to each release.
	GitHubManifestAsset = "update-manifest.json"
)

// Source is one place to fetch a manifest and its detached signature from.
type Source struct {
	Name         string
	ManifestURL  string
	SignatureURL string
}

// DefaultSources returns the R2 manifest first and the GitHub release copy as
// a fallback.
func DefaultSources(channel string) []Source {
	return []Source{
		{
			Name:         "r2",
			ManifestURL:  R2ManifestBase + channel + "/manifest.json",
			SignatureURL: R2ManifestBase + channel + "/manifest.json.sig",
		},
		{
			Name:         "github",
			ManifestURL:  GitHubLatestDownload + GitHubManifestAsset,
			SignatureURL: GitHubLatestDownload + GitHubManifestAsset + ".sig",
		},
	}
}

// Fetcher downloads and verifies manifests.
type Fetcher struct {
	Client    *http.Client
	UserAgent string
	Keys      []*ecdsa.PublicKey
	Channel   string
}

// FetchResult is a verified manifest together with where it came from.
type FetchResult struct {
	Manifest *Manifest
	Raw      []byte
	Source   Source
}

// Fetch tries each source in order and returns the first manifest whose
// signature verifies and whose channel matches.
func (f *Fetcher) Fetch(ctx context.Context, sources []Source) (FetchResult, error) {
	if len(sources) == 0 {
		return FetchResult{}, errors.New("no update sources")
	}
	var errs []string
	for _, source := range sources {
		result, err := f.fetchOne(ctx, source)
		if err == nil {
			return result, nil
		}
		if ctx.Err() != nil {
			return FetchResult{}, ctx.Err()
		}
		errs = append(errs, fmt.Sprintf("%s: %v", source.Name, err))
	}
	return FetchResult{}, fmt.Errorf("无法获取更新信息（%s）", strings.Join(errs, "；"))
}

func (f *Fetcher) fetchOne(ctx context.Context, source Source) (FetchResult, error) {
	raw, err := f.get(ctx, source.ManifestURL, MaxManifestBytes)
	if err != nil {
		return FetchResult{}, err
	}
	sig, err := f.get(ctx, source.SignatureURL, MaxSignatureBytes)
	if err != nil {
		return FetchResult{}, err
	}
	if err := VerifyManifest(raw, sig, f.Keys); err != nil {
		return FetchResult{}, err
	}
	m, err := ParseManifest(raw)
	if err != nil {
		return FetchResult{}, err
	}
	if f.Channel != "" && m.Channel != f.Channel {
		return FetchResult{}, fmt.Errorf("manifest channel %q, want %q", m.Channel, f.Channel)
	}
	return FetchResult{Manifest: m, Raw: raw, Source: source}, nil
}

func (f *Fetcher) get(ctx context.Context, url string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	if f.UserAgent != "" {
		req.Header.Set("User-Agent", f.UserAgent)
	}
	req.Header.Set("Cache-Control", "no-cache")
	client := f.Client
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: %s", url, resp.Status)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("GET %s: response larger than %d bytes", url, limit)
	}
	return data, nil
}
