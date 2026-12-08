package backend

import (
	"context"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"

	"image-studio/shared/updater"
)

const (
	// updateChangelogURLEnv points the version history at another signed
	// changelog (signature at the same URL + ".sig") to test a release
	// locally. The signature must still verify against the built-in keys.
	updateChangelogURLEnv = "IMAGE_STUDIO_UPDATE_CHANGELOG_URL"
	// releaseHistoryTTL keeps reopening the history off the network.
	releaseHistoryTTL = 10 * time.Minute
)

// AppReleaseHistory is the signed release history: the notes of every
// published version, newest first, plus the running version so the frontend
// can mark it and show everything between it and the newest release.
type AppReleaseHistory struct {
	CurrentVersion string            `json:"currentVersion"`
	Releases       []AppReleaseEntry `json:"releases"`
}

// AppReleaseEntry is one release; the field names match AppUpdateInfo.
type AppReleaseEntry struct {
	Version     string `json:"version"`
	Tag         string `json:"tag"`
	Title       string `json:"title,omitempty"`
	PublishedAt string `json:"publishedAt,omitempty"`
	Body        string `json:"body,omitempty"`
	ReleaseURL  string `json:"releaseURL"`
}

// appReleaseHistoryCache holds the last successful fetch. Its zero value is
// ready to use.
type appReleaseHistoryCache struct {
	mu      sync.Mutex
	history AppReleaseHistory
	fetched time.Time
}

// GetAppReleaseHistory returns the notes of every published release. Only the
// signed release history is used; there is no unsigned fallback.
func (s *Service) GetAppReleaseHistory() (AppReleaseHistory, error) {
	currentVersion, err := currentDesktopAppVersion()
	if err != nil {
		return AppReleaseHistory{}, err
	}
	if cached, ok := s.cachedAppReleaseHistory(currentVersion); ok {
		return cached, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), manifestCheckTimeout)
	defer cancel()
	fetcher := &updater.Fetcher{
		Client:    newAppUpdateHTTPClient(manifestRequestTimeout),
		UserAgent: appUpdateUserAgent(currentVersion),
		Keys:      appUpdateTrustedKeys(),
		Channel:   updater.ChannelStable,
	}
	changelog, err := fetcher.FetchChangelog(ctx, appReleaseHistorySources())
	if err != nil {
		return AppReleaseHistory{}, fmt.Errorf("无法获取版本历史（%w）", err)
	}
	history := AppReleaseHistory{
		CurrentVersion: currentVersion,
		Releases:       make([]AppReleaseEntry, 0, len(changelog.Releases)),
	}
	for _, release := range changelog.Releases {
		history.Releases = append(history.Releases, AppReleaseEntry{
			Version:     release.Version,
			Tag:         release.Tag,
			Title:       release.Title,
			PublishedAt: release.PubDate,
			Body:        release.Notes,
			ReleaseURL:  chooseReleaseURL(release.ReleasePage),
		})
	}
	s.rememberAppReleaseHistory(history)
	return history, nil
}

// appReleaseHistorySources prefers R2 and falls back to the copy attached to
// the latest GitHub release.
func appReleaseHistorySources() []updater.Source {
	if override := strings.TrimSpace(os.Getenv(updateChangelogURLEnv)); override != "" {
		return []updater.Source{{Name: "override", ManifestURL: override, SignatureURL: override + ".sig"}}
	}
	return updater.DefaultChangelogSources(updater.ChannelStable)
}

func (s *Service) cachedAppReleaseHistory(currentVersion string) (AppReleaseHistory, bool) {
	c := &s.releaseHistory
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.history.Releases) == 0 || c.history.CurrentVersion != currentVersion {
		return AppReleaseHistory{}, false
	}
	if time.Since(c.fetched) > releaseHistoryTTL {
		return AppReleaseHistory{}, false
	}
	return c.history.clone(), true
}

func (s *Service) rememberAppReleaseHistory(history AppReleaseHistory) {
	c := &s.releaseHistory
	c.mu.Lock()
	c.history, c.fetched = history.clone(), time.Now()
	c.mu.Unlock()
}

// clone copies the slice so a caller cannot change what is cached.
func (h AppReleaseHistory) clone() AppReleaseHistory {
	out := h
	out.Releases = append([]AppReleaseEntry(nil), h.Releases...)
	return out
}
