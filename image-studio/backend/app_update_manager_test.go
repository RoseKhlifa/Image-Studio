package backend

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"image-studio/shared/updater"
)

func waitForAppUpdatePhase(t *testing.T, svc *Service, phases ...string) AppUpdateStatus {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for {
		status := svc.GetAppUpdateStatus()
		for _, phase := range phases {
			if status.Phase == phase {
				return status
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %v, last status %+v", phases, status)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func testPayload(size int) []byte {
	data := make([]byte, size)
	for i := range data {
		data[i] = byte(i*31 + i/97)
	}
	return data
}

// checkAndStart publishes a manifest offering payload, checks for it and
// starts the download.
func checkAndStart(t *testing.T, env *updateTestEnv, svc *Service, payload []byte) *updater.Manifest {
	t.Helper()
	manifest := env.server.newTestManifest("1.4.0", map[string][]byte{updater.FileWindowsAMD64: payload})
	env.server.publish(t, manifest, env.key)
	info, err := svc.CheckForAppUpdate()
	if err != nil {
		t.Fatal(err)
	}
	if !info.CanInstall {
		t.Fatalf("update is not installable: %+v", info)
	}
	status, err := svc.StartAppUpdate()
	if err != nil {
		t.Fatal(err)
	}
	if status.Phase != AppUpdatePhaseDownloading && status.Phase != AppUpdatePhaseReady {
		t.Fatalf("StartAppUpdate returned %+v", status)
	}
	return manifest
}

func TestStartAppUpdateDownloadsAndVerifiesThePackage(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	svc := new(Service)
	payload := testPayload(300_000)
	checkAndStart(t, env, svc, payload)

	status := waitForAppUpdatePhase(t, svc, AppUpdatePhaseReady, AppUpdatePhaseError)
	if status.Phase != AppUpdatePhaseReady || status.Version != "1.4.0" || status.Received != int64(len(payload)) || status.Total != int64(len(payload)) {
		t.Fatalf("final status %+v", status)
	}
	got, err := os.ReadFile(svc.appUpdates.packagePath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, payload) {
		t.Fatal("downloaded package differs from the published one")
	}
	if again, err := svc.StartAppUpdate(); err != nil || again.Phase != AppUpdatePhaseReady {
		t.Fatalf("starting again once ready must be a no-op, got %+v, %v", again, err)
	}
}

func TestStartAppUpdateNeedsAnOffer(t *testing.T) {
	if _, err := new(Service).StartAppUpdate(); err == nil {
		t.Fatal("starting without a checked update must fail")
	}
}

func TestStartAppUpdateReportsChecksumFailures(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	svc := new(Service)
	payload := testPayload(50_000)
	manifest := env.server.newTestManifest("1.4.0", map[string][]byte{updater.FileWindowsAMD64: payload})
	env.server.publish(t, manifest, env.key)
	if _, err := svc.CheckForAppUpdate(); err != nil {
		t.Fatal(err)
	}
	env.server.setPackage(manifest.Files[updater.FileWindowsAMD64].Name, bytes.Repeat([]byte{'x'}, len(payload)))
	if _, err := svc.StartAppUpdate(); err != nil {
		t.Fatal(err)
	}
	status := waitForAppUpdatePhase(t, svc, AppUpdatePhaseReady, AppUpdatePhaseError)
	if status.Phase != AppUpdatePhaseError || status.Error != "更新包校验失败，请稍后重试" || status.Detail == "" {
		t.Fatalf("want a checksum error, got %+v", status)
	}
	if svc.appUpdates.packagePath != "" {
		t.Fatal("a corrupt package must never become installable")
	}

	// A new check clears the error so the dialog can offer the update again.
	env.server.setPackage(manifest.Files[updater.FileWindowsAMD64].Name, payload)
	if _, err := svc.CheckForAppUpdate(); err != nil {
		t.Fatal(err)
	}
	if status := svc.GetAppUpdateStatus(); status.Phase != AppUpdatePhaseIdle {
		t.Fatalf("a new check must reset the error, got %+v", status)
	}
	if _, err := svc.StartAppUpdate(); err != nil {
		t.Fatal(err)
	}
	if status := waitForAppUpdatePhase(t, svc, AppUpdatePhaseReady, AppUpdatePhaseError); status.Phase != AppUpdatePhaseReady {
		t.Fatalf("retry after the mirror recovered: %+v", status)
	}
}

func TestCancelAppUpdateKeepsBytesForResume(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	svc := new(Service)
	payload := testPayload(400_000)
	env.server.setStall(true)
	checkAndStart(t, env, svc, payload)

	deadline := time.Now().Add(10 * time.Second)
	for svc.GetAppUpdateStatus().Received == 0 {
		if time.Now().After(deadline) {
			t.Fatal("no progress reported before the stall")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if status := svc.CancelAppUpdate(); status.Phase != AppUpdatePhaseIdle {
		t.Fatalf("CancelAppUpdate = %+v, want idle", status)
	}
	parts, _ := filepath.Glob(filepath.Join(filepath.Dir(prepareTestPackageDir(t, svc)), "*.part"))
	if len(parts) != 1 {
		t.Fatalf("the partial download must be kept, found %v", parts)
	}

	env.server.setStall(false)
	if _, err := svc.StartAppUpdate(); err != nil {
		t.Fatal(err)
	}
	if status := waitForAppUpdatePhase(t, svc, AppUpdatePhaseReady, AppUpdatePhaseError); status.Phase != AppUpdatePhaseReady {
		t.Fatalf("resumed download: %+v", status)
	}
	ranges := env.server.packageRanges()
	last := ranges[len(ranges)-1]
	if !strings.HasPrefix(last, "bytes=") || last == "bytes=0-" {
		t.Fatalf("the second download must resume with a Range request, got %q", ranges)
	}
}

// prepareTestPackageDir returns the package path of the remembered offer.
func prepareTestPackageDir(t *testing.T, svc *Service) string {
	t.Helper()
	svc.appUpdates.mu.Lock()
	offer := svc.appUpdates.offer
	svc.appUpdates.mu.Unlock()
	if offer == nil {
		t.Fatal("no remembered offer")
	}
	path, err := prepareAppUpdatePackagePath(offer)
	if err != nil {
		t.Fatal(err)
	}
	return path
}

func TestRememberOfferKeepsADownloadedUpdate(t *testing.T) {
	svc := new(Service)
	ready := &appUpdateOffer{version: "1.4.0"}
	svc.appUpdates.offer = ready
	svc.appUpdates.packagePath = "pkg"
	svc.appUpdates.status = AppUpdateStatus{Phase: AppUpdatePhaseReady, Version: "1.4.0"}

	// An automatic check held back by a staged rollout offers nothing.
	svc.rememberAppUpdateOffer(nil)
	svc.rememberAppUpdateOffer(&appUpdateOffer{version: "1.4.0"})
	if svc.appUpdates.offer != ready || svc.GetAppUpdateStatus().Phase != AppUpdatePhaseReady {
		t.Fatal("the downloaded update must survive checks that offer nothing new")
	}

	newer := &appUpdateOffer{version: "1.4.1"}
	svc.rememberAppUpdateOffer(newer)
	if svc.appUpdates.offer != newer || svc.appUpdates.packagePath != "" || svc.GetAppUpdateStatus().Phase != AppUpdatePhaseIdle {
		t.Fatal("a newer release must replace the downloaded one")
	}
}

func TestPrepareAppUpdatePackagePathDropsOtherVersions(t *testing.T) {
	root := filepath.Join(t.TempDir(), "updates")
	original := appUpdateDownloadsDir
	appUpdateDownloadsDir = func() (string, error) { return root, nil }
	t.Cleanup(func() { appUpdateDownloadsDir = original })

	stale := filepath.Join(root, "1.3.9", "old.exe")
	if err := os.MkdirAll(filepath.Dir(stale), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(stale, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	path, err := prepareAppUpdatePackagePath(&appUpdateOffer{version: "1.4.0", file: updater.File{Name: "image-studio-1.4.0-windows-amd64.exe"}})
	if err != nil {
		t.Fatal(err)
	}
	if path != filepath.Join(root, "1.4.0", "image-studio-1.4.0-windows-amd64.exe") {
		t.Fatalf("package path = %s", path)
	}
	if _, err := os.Stat(filepath.Dir(stale)); !os.IsNotExist(err) {
		t.Fatal("packages of other versions must be removed")
	}
}
