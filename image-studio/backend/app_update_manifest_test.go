package backend

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/yuanhua/image-gptcodex/pkg/client"

	"image-studio/shared/updater"
)

type manifestServer struct {
	srv *httptest.Server

	mu       sync.Mutex
	manifest []byte
	sig      []byte
	// packages maps file names to payloads served under /packages/.
	packages map[string][]byte
	// stall sends half of a package and then hangs until the client leaves.
	stall bool
	// ranges records the Range header of every package request.
	ranges []string
}

func (m *manifestServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	m.mu.Lock()
	manifest, sig, stall := m.manifest, m.sig, m.stall
	name, isPackage := strings.CutPrefix(r.URL.Path, "/packages/")
	payload := m.packages[name]
	if isPackage {
		m.ranges = append(m.ranges, r.Header.Get("Range"))
	}
	m.mu.Unlock()

	switch {
	case r.URL.Path == "/stable/manifest.json" && manifest != nil:
		w.Write(manifest)
	case r.URL.Path == "/stable/manifest.json.sig" && sig != nil:
		w.Write(sig)
	case isPackage && payload != nil && stall:
		w.Header().Set("Content-Length", strconv.Itoa(len(payload)))
		w.WriteHeader(http.StatusOK)
		w.Write(payload[:len(payload)/2])
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	case isPackage && payload != nil:
		http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(payload))
	default:
		http.NotFound(w, r)
	}
}

func (m *manifestServer) setStall(stall bool) {
	m.mu.Lock()
	m.stall = stall
	m.mu.Unlock()
}

func (m *manifestServer) packageRanges() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.ranges...)
}

// newTestManifest returns a manifest for version whose mirror is this
// server, listing the given package payloads.
func (m *manifestServer) newTestManifest(version string, files map[string][]byte) *updater.Manifest {
	manifest := &updater.Manifest{
		Schema:      updater.SchemaVersion,
		Product:     updater.Product,
		Channel:     updater.ChannelStable,
		Version:     version,
		Tag:         "v" + version,
		PubDate:     "2026-12-10T08:00:00Z",
		Notes:       "## 更新内容\n\n- 应用内更新",
		ReleasePage: "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v" + version,
		Mirrors:     []string{m.srv.URL + "/packages/"},
		Files:       map[string]updater.File{},
	}
	for key, payload := range files {
		name := fmt.Sprintf(updater.AssetNamePatterns[key], version)
		m.setPackage(name, payload)
		manifest.Files[key] = updater.File{Name: name, Size: int64(len(payload)), SHA256: sha256Hex(payload)}
	}
	return manifest
}

func (m *manifestServer) setPackage(name string, payload []byte) {
	m.mu.Lock()
	m.packages[name] = payload
	m.mu.Unlock()
}

func (m *manifestServer) publish(t *testing.T, manifest *updater.Manifest, key *ecdsa.PrivateKey) {
	t.Helper()
	data, err := manifest.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	sig, err := updater.SignManifest(data, key)
	if err != nil {
		t.Fatal(err)
	}
	m.mu.Lock()
	m.manifest, m.sig = data, sig
	m.mu.Unlock()
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

type updateTestEnv struct {
	server *manifestServer
	key    *ecdsa.PrivateKey
	target updater.Target
}

// setupUpdateTest serves manifests from a local server signed by a test key
// the client trusts, pins the running version and the install target, and
// keeps updater state in a temp dir.
func setupUpdateTest(t *testing.T, currentVersion string) *updateTestEnv {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	server := &manifestServer{packages: map[string][]byte{}}
	server.srv = httptest.NewServer(server)
	t.Cleanup(server.srv.Close)

	env := &updateTestEnv{
		server: server,
		key:    key,
		target: updater.Target{Kind: updater.KindWindowsPortable, FileKey: updater.FileWindowsAMD64},
	}
	originalKeys, originalTarget, originalVersion, originalAPI, originalDownloads := appUpdateTrustedKeys, detectAppInstallTarget, client.Version, latestReleaseAPIDefaultURL, appUpdateDownloadsDir
	appUpdateTrustedKeys = func() []*ecdsa.PublicKey { return []*ecdsa.PublicKey{&key.PublicKey} }
	detectAppInstallTarget = func() updater.Target { return env.target }
	client.Version = currentVersion
	// The GitHub API fallback must never reach the network in tests.
	latestReleaseAPIDefaultURL = server.srv.URL + "/missing-github-api"
	downloads := filepath.Join(t.TempDir(), "updates")
	appUpdateDownloadsDir = func() (string, error) { return downloads, nil }
	t.Cleanup(func() {
		appUpdateTrustedKeys, detectAppInstallTarget, client.Version, latestReleaseAPIDefaultURL, appUpdateDownloadsDir = originalKeys, originalTarget, originalVersion, originalAPI, originalDownloads
	})
	t.Setenv(updateManifestURLEnv, server.srv.URL+"/stable/manifest.json")
	t.Setenv(latestReleaseAPIURLEnv, "")
	useTempAppUpdateState(t)
	return env
}

func TestCheckForAppUpdateUsesSignedManifest(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	payload := []byte("new portable build")
	env.server.publish(t, env.server.newTestManifest("1.4.0", map[string][]byte{updater.FileWindowsAMD64: payload}), env.key)

	info, err := new(Service).CheckForAppUpdate()
	if err != nil {
		t.Fatal(err)
	}
	if !info.HasUpdate || !info.CanInstall || info.Source != appUpdateSourceManifest {
		t.Fatalf("want an installable manifest update, got %+v", info)
	}
	if info.CurrentVersion != "1.3.6" || info.LatestVersion != "1.4.0" || info.ReleaseTag != "v1.4.0" {
		t.Fatalf("versions = %+v", info)
	}
	if info.DownloadSize != int64(len(payload)) || info.InstallKind != string(updater.KindWindowsPortable) {
		t.Fatalf("download details = %+v", info)
	}
	if info.Body != "## 更新内容\n\n- 应用内更新" || !strings.HasSuffix(info.ReleaseURL, "/tag/v1.4.0") {
		t.Fatalf("release notes or page = %q %q", info.Body, info.ReleaseURL)
	}
}

func TestCheckForAppUpdateNoUpdateForCurrentOrCIBuild(t *testing.T) {
	for _, current := range []string{"1.4.0", "1.4.1", "1.4.0-ci.30.1+0f9cea06197e"} {
		env := setupUpdateTest(t, current)
		env.server.publish(t, env.server.newTestManifest("1.4.0", map[string][]byte{updater.FileWindowsAMD64: []byte("x")}), env.key)
		info, err := new(Service).CheckForAppUpdate()
		if err != nil {
			t.Fatal(err)
		}
		if info.HasUpdate || info.CanInstall {
			t.Fatalf("%s must not be offered 1.4.0: %+v", current, info)
		}
	}
}

func TestCheckForAppUpdateRolloutOnlyHoldsAutomaticChecks(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	manifest := env.server.newTestManifest("1.4.0", map[string][]byte{updater.FileWindowsAMD64: []byte("x")})
	zero := 0
	manifest.Rollout = &zero
	env.server.publish(t, manifest, env.key)

	svc := new(Service)
	auto, err := svc.CheckForAppUpdate()
	if err != nil {
		t.Fatal(err)
	}
	if auto.HasUpdate {
		t.Fatalf("a 0%% rollout must hold automatic checks back: %+v", auto)
	}
	manual, err := svc.CheckForAppUpdateManually()
	if err != nil {
		t.Fatal(err)
	}
	if !manual.HasUpdate || !manual.CanInstall {
		t.Fatalf("manual checks skip the rollout: %+v", manual)
	}
}

func TestCheckForAppUpdateExplainsManualInstalls(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	env.target = updater.Target{Kind: updater.KindWindowsStore, Reason: appUpdateReasonMSIX}
	env.server.publish(t, env.server.newTestManifest("1.4.0", map[string][]byte{updater.FileWindowsInstaller: []byte("x")}), env.key)

	info, err := new(Service).CheckForAppUpdate()
	if err != nil {
		t.Fatal(err)
	}
	if !info.HasUpdate || info.CanInstall || info.ManualReason != appUpdateReasonMSIX {
		t.Fatalf("want a manual update explained by the MSIX reason, got %+v", info)
	}
}

func TestCheckForAppUpdateHonoursDisabledKinds(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	manifest := env.server.newTestManifest("1.4.0", map[string][]byte{updater.FileWindowsAMD64: []byte("x")})
	manifest.DisabledKinds = []string{string(updater.KindWindowsPortable)}
	env.server.publish(t, manifest, env.key)

	info, err := new(Service).CheckForAppUpdate()
	if err != nil {
		t.Fatal(err)
	}
	if !info.HasUpdate || info.CanInstall || info.ManualReason == "" {
		t.Fatalf("a disabled install kind must fall back to a manual download: %+v", info)
	}
}

func TestCheckForAppUpdateFallsBackToGitHubForUntrustedManifests(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	attacker, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	env.server.publish(t, env.server.newTestManifest("9.9.9", map[string][]byte{updater.FileWindowsAMD64: []byte("evil")}), attacker)

	github := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("User-Agent"); got != "ImageStudio/1.3.6" {
			t.Errorf("User-Agent = %q", got)
		}
		fmt.Fprint(w, `{"tag_name":"v1.4.0","name":"v1.4.0","html_url":"https://example.com/v1.4.0","body":"notes"}`)
	}))
	defer github.Close()
	latestReleaseAPIDefaultURL = github.URL

	info, err := new(Service).CheckForAppUpdate()
	if err != nil {
		t.Fatal(err)
	}
	if info.Source != appUpdateSourceGitHub || info.LatestVersion != "1.4.0" || !info.HasUpdate || info.CanInstall {
		t.Fatalf("want the GitHub fallback without in-app install, got %+v", info)
	}
}

func TestCheckForAppUpdateReportsManifestErrorWhenEverythingFails(t *testing.T) {
	setupUpdateTest(t, "1.3.6")
	_, err := new(Service).CheckForAppUpdate()
	if err == nil || !strings.Contains(err.Error(), "无法获取更新信息") {
		t.Fatalf("want the manifest error, got %v", err)
	}
}

func TestLatestReleaseOverrideSkipsTheManifest(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	env.server.publish(t, env.server.newTestManifest("1.5.0", map[string][]byte{updater.FileWindowsAMD64: []byte("x")}), env.key)
	github := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"tag_name":"v1.3.6","html_url":"https://example.com/v1.3.6"}`)
	}))
	defer github.Close()
	t.Setenv(latestReleaseAPIURLEnv, github.URL)

	info, err := new(Service).CheckForAppUpdate()
	if err != nil {
		t.Fatal(err)
	}
	if info.Source != appUpdateSourceGitHub || info.LatestVersion != "1.3.6" || info.HasUpdate {
		t.Fatalf("the release API override must decide the result, got %+v", info)
	}
}

func TestAppUpdateHTTPClientNeverProxiesLoopback(t *testing.T) {
	transport := newAppUpdateHTTPClient(0).Transport.(*http.Transport)
	for _, raw := range []string{"http://127.0.0.1:8080/x", "http://localhost/x", "http://[::1]:9/x"} {
		req, _ := http.NewRequest(http.MethodGet, raw, nil)
		proxy, err := transport.Proxy(req)
		if err != nil || proxy != nil {
			t.Fatalf("%s: proxy = %v, %v", raw, proxy, err)
		}
	}
}
