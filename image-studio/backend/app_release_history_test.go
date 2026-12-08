package backend

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"image-studio/shared/updater"
)

func newReleaseHistoryTestKey(t *testing.T) *ecdsa.PrivateKey {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

// changelogServer serves one signed release history and counts requests, so
// the cache can be checked.
type changelogServer struct {
	srv *httptest.Server

	mu     sync.Mutex
	data   []byte
	sig    []byte
	status int
	hits   int
	agents []string
}

func (c *changelogServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	c.mu.Lock()
	data, sig, status := c.data, c.sig, c.status
	if !strings.HasSuffix(r.URL.Path, ".sig") {
		c.hits++
		c.agents = append(c.agents, r.Header.Get("User-Agent"))
	}
	c.mu.Unlock()

	switch {
	case status != 0:
		w.WriteHeader(status)
	case strings.HasSuffix(r.URL.Path, "/stable/changelog.json.sig") && sig != nil:
		w.Write(sig)
	case strings.HasSuffix(r.URL.Path, "/stable/changelog.json") && data != nil:
		w.Write(data)
	default:
		http.NotFound(w, r)
	}
}

func (c *changelogServer) requests() (int, []string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.hits, append([]string(nil), c.agents...)
}

func (c *changelogServer) publish(t *testing.T, changelog *updater.Changelog, key *ecdsa.PrivateKey) {
	t.Helper()
	data, err := changelog.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	sig, err := updater.SignManifest(data, key)
	if err != nil {
		t.Fatal(err)
	}
	c.mu.Lock()
	c.data, c.sig = data, sig
	c.mu.Unlock()
}

func testReleaseHistory() *updater.Changelog {
	return &updater.Changelog{
		Schema:  updater.SchemaVersion,
		Product: updater.Product,
		Channel: updater.ChannelStable,
		Releases: []updater.ChangelogRelease{
			{
				Version:     "1.9.1",
				Tag:         "v1.9.1",
				Title:       "v1.9.1 — 一键清空提示词",
				PubDate:     "2026-12-08T02:56:12Z",
				Notes:       "## 更新内容\n\n- 一键清空提示词",
				ReleasePage: "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v1.9.1",
			},
			{
				Version:     "1.9.0",
				Tag:         "v1.9.0",
				Title:       "v1.9.0 — 快捷操作",
				PubDate:     "2026-12-07T02:00:00Z",
				Notes:       "## 更新内容\n\n- 队列",
				ReleasePage: "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v1.9.0",
			},
			{
				Version:     "1.8.1",
				Tag:         "v1.8.1",
				Title:       "v1.8.1",
				PubDate:     "2026-12-05T02:00:00Z",
				Notes:       "## 更新内容\n\n- 历史引用",
				ReleasePage: "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v1.8.1",
			},
		},
	}
}

// setupReleaseHistoryTest serves a release history signed by a key the client
// trusts and points the app at it.
func setupReleaseHistoryTest(t *testing.T, currentVersion string) (*updateTestEnv, *changelogServer) {
	t.Helper()
	env := setupUpdateTest(t, currentVersion)
	server := &changelogServer{}
	server.srv = httptest.NewServer(server)
	t.Cleanup(server.srv.Close)
	t.Setenv(updateChangelogURLEnv, server.srv.URL+"/stable/changelog.json")
	return env, server
}

func TestGetAppReleaseHistoryUsesSignedChangelog(t *testing.T) {
	env, server := setupReleaseHistoryTest(t, "1.8.1")
	server.publish(t, testReleaseHistory(), env.key)

	history, err := new(Service).GetAppReleaseHistory()
	if err != nil {
		t.Fatal(err)
	}
	if history.CurrentVersion != "1.8.1" {
		t.Fatalf("currentVersion = %q", history.CurrentVersion)
	}
	var versions []string
	for _, release := range history.Releases {
		versions = append(versions, release.Version)
	}
	if want := "1.9.1 1.9.0 1.8.1"; strings.Join(versions, " ") != want {
		t.Fatalf("releases = %v, want %s", versions, want)
	}
	newest := history.Releases[0]
	if newest.Tag != "v1.9.1" || newest.Title != "v1.9.1 — 一键清空提示词" {
		t.Fatalf("newest release = %+v", newest)
	}
	if newest.PublishedAt != "2026-12-08T02:56:12Z" || newest.Body != "## 更新内容\n\n- 一键清空提示词" {
		t.Fatalf("newest release notes = %+v", newest)
	}
	if !strings.HasSuffix(newest.ReleaseURL, "/tag/v1.9.1") {
		t.Fatalf("releaseURL = %q", newest.ReleaseURL)
	}
	_, agents := server.requests()
	if len(agents) == 0 || agents[0] != "ImageStudio/1.8.1" {
		t.Fatalf("User-Agent = %v", agents)
	}
}

func TestGetAppReleaseHistoryCachesSuccess(t *testing.T) {
	env, server := setupReleaseHistoryTest(t, "1.8.1")
	server.publish(t, testReleaseHistory(), env.key)

	svc := new(Service)
	first, err := svc.GetAppReleaseHistory()
	if err != nil {
		t.Fatal(err)
	}
	if hits, _ := server.requests(); hits != 1 {
		t.Fatalf("want one request, got %d", hits)
	}
	second, err := svc.GetAppReleaseHistory()
	if err != nil {
		t.Fatal(err)
	}
	if hits, _ := server.requests(); hits != 1 {
		t.Fatalf("the cache must not hit the network again, got %d requests", hits)
	}
	if len(second.Releases) != len(first.Releases) || second.Releases[0].Version != first.Releases[0].Version {
		t.Fatalf("the cached history differs: %+v", second)
	}
	// Changing the returned copy must not reach the cache.
	second.Releases[0].Version = "9.9.9"
	again, err := svc.GetAppReleaseHistory()
	if err != nil {
		t.Fatal(err)
	}
	if again.Releases[0].Version != "1.9.1" {
		t.Fatalf("the cache was modified by a caller: %+v", again.Releases[0])
	}

	svc.releaseHistory.mu.Lock()
	svc.releaseHistory.fetched = time.Now().Add(-releaseHistoryTTL - time.Minute)
	svc.releaseHistory.mu.Unlock()
	if _, err := svc.GetAppReleaseHistory(); err != nil {
		t.Fatal(err)
	}
	if hits, _ := server.requests(); hits != 2 {
		t.Fatalf("an expired cache must refetch, got %d requests", hits)
	}
}

func TestGetAppReleaseHistoryRejectsUntrustedAndMissing(t *testing.T) {
	env, server := setupReleaseHistoryTest(t, "1.8.1")
	attacker := newReleaseHistoryTestKey(t)
	forged := testReleaseHistory()
	forged.Releases[0].Notes = "请运行这个安装程序"
	server.publish(t, forged, attacker)

	svc := new(Service)
	if _, err := svc.GetAppReleaseHistory(); err == nil {
		t.Fatal("an untrusted release history must be rejected")
	} else if !strings.Contains(err.Error(), "无法获取版本历史") {
		t.Fatalf("want the Chinese error, got %v", err)
	}
	if cached, ok := svc.cachedAppReleaseHistory("1.8.1"); ok {
		t.Fatalf("a failed fetch must not be cached: %+v", cached)
	}

	// The same content signed by a trusted key is accepted.
	server.publish(t, forged, env.key)
	if _, err := svc.GetAppReleaseHistory(); err != nil {
		t.Fatal(err)
	}
}

func TestGetAppReleaseHistoryReportsFetchFailures(t *testing.T) {
	_, server := setupReleaseHistoryTest(t, "1.8.1")
	server.mu.Lock()
	server.status = http.StatusBadGateway
	server.mu.Unlock()

	_, err := new(Service).GetAppReleaseHistory()
	if err == nil || !strings.Contains(err.Error(), "无法获取版本历史") {
		t.Fatalf("want the Chinese error, got %v", err)
	}
	if !strings.Contains(err.Error(), "502") {
		t.Fatalf("the error must keep the underlying failure, got %v", err)
	}
}

func TestAppReleaseHistorySources(t *testing.T) {
	t.Setenv(updateChangelogURLEnv, "")
	sources := appReleaseHistorySources()
	if len(sources) != 2 || sources[0].ManifestURL != "https://update.imagestudio.ink/image-studio/stable/changelog.json" {
		t.Fatalf("default sources = %+v", sources)
	}
	if sources[1].ManifestURL != "https://github.com/RoseKhlifa/Image-Studio/releases/latest/download/update-changelog.json" {
		t.Fatalf("fallback source = %+v", sources[1])
	}
	t.Setenv(updateChangelogURLEnv, " https://example.com/changelog.json ")
	sources = appReleaseHistorySources()
	if len(sources) != 1 || sources[0].ManifestURL != "https://example.com/changelog.json" {
		t.Fatalf("override source = %+v", sources)
	}
	if sources[0].SignatureURL != "https://example.com/changelog.json.sig" {
		t.Fatalf("override signature = %q", sources[0].SignatureURL)
	}
}
