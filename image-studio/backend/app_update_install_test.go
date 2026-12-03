package backend

import (
	"errors"
	"os"
	"strings"
	"testing"

	"image-studio/shared/updater"
)

// readyAppUpdate checks for and downloads a 1.4.0 update.
func readyAppUpdate(t *testing.T, env *updateTestEnv, svc *Service) {
	t.Helper()
	checkAndStart(t, env, svc, testPayload(120_000))
	if status := waitForAppUpdatePhase(t, svc, AppUpdatePhaseReady, AppUpdatePhaseError); status.Phase != AppUpdatePhaseReady {
		t.Fatalf("download did not finish: %+v", status)
	}
}

type installCall struct {
	kind updater.InstallKind
	pkg  string
}

// fakeInstaller replaces the platform installer and records its calls.
func fakeInstaller(t *testing.T, result func() error) *[]installCall {
	t.Helper()
	var calls []installCall
	original := installAppUpdatePackage
	installAppUpdatePackage = func(offer *appUpdateOffer, pkg string) error {
		calls = append(calls, installCall{kind: offer.kind, pkg: pkg})
		return result()
	}
	t.Cleanup(func() { installAppUpdatePackage = original })
	return &calls
}

func readPendingInstall(t *testing.T) *appUpdatePendingInstall {
	t.Helper()
	appUpdateStateMu.Lock()
	defer appUpdateStateMu.Unlock()
	state, err := readAppUpdateStateLocked()
	if err != nil {
		t.Fatal(err)
	}
	return state.Pending
}

func TestInstallAppUpdateHandsThePackageToTheInstaller(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	svc := new(Service)
	readyAppUpdate(t, env, svc)
	calls := fakeInstaller(t, func() error { return nil })

	if err := svc.InstallAppUpdate(); err != nil {
		t.Fatal(err)
	}
	if len(*calls) != 1 || (*calls)[0].kind != updater.KindWindowsPortable || (*calls)[0].pkg != svc.appUpdates.packagePath {
		t.Fatalf("installer calls = %+v", *calls)
	}
	if status := svc.GetAppUpdateStatus(); status.Phase != AppUpdatePhaseInstalling {
		t.Fatalf("status after a successful hand-off = %+v", status)
	}
	pending := readPendingInstall(t)
	if pending == nil || pending.FromVersion != "1.3.6" || pending.ToVersion != "1.4.0" || pending.Kind != string(updater.KindWindowsPortable) || pending.StartedAt == "" {
		t.Fatalf("pending install = %+v", pending)
	}
}

func TestInstallAppUpdateFailureKeepsThePackageForARetry(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	svc := new(Service)
	readyAppUpdate(t, env, svc)
	fail := true
	calls := fakeInstaller(t, func() error {
		if fail {
			return newAppUpdateError("已取消：安装更新需要管理员权限", errors.New("ERROR_CANCELLED"))
		}
		return nil
	})

	err := svc.InstallAppUpdate()
	if err == nil || err.Error() != "已取消：安装更新需要管理员权限" {
		t.Fatalf("InstallAppUpdate error = %v", err)
	}
	status := svc.GetAppUpdateStatus()
	if status.Phase != AppUpdatePhaseReady || status.Error != "已取消：安装更新需要管理员权限" || !strings.Contains(status.Detail, "ERROR_CANCELLED") {
		t.Fatalf("status after a failed install = %+v", status)
	}
	if readPendingInstall(t) != nil {
		t.Fatal("a failed install must not leave a pending update behind")
	}

	fail = false
	if err := svc.InstallAppUpdate(); err != nil {
		t.Fatalf("retry: %v", err)
	}
	if len(*calls) != 2 {
		t.Fatalf("installer calls = %d, want 2", len(*calls))
	}
}

func TestInstallAppUpdateRejectsAChangedPackage(t *testing.T) {
	env := setupUpdateTest(t, "1.3.6")
	svc := new(Service)
	readyAppUpdate(t, env, svc)
	calls := fakeInstaller(t, func() error { return nil })

	info, err := os.Stat(svc.appUpdates.packagePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(svc.appUpdates.packagePath, make([]byte, info.Size()), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := svc.InstallAppUpdate(); err == nil {
		t.Fatal("a package that changed after download must not be installed")
	}
	if len(*calls) != 0 {
		t.Fatal("the installer must not run for a changed package")
	}
	status := svc.GetAppUpdateStatus()
	if status.Phase != AppUpdatePhaseError || status.Error != errAppUpdatePackageChanged.Error() || svc.appUpdates.packagePath != "" {
		t.Fatalf("status = %+v, package %q", status, svc.appUpdates.packagePath)
	}
}

func TestInstallAppUpdateNeedsAFinishedDownload(t *testing.T) {
	if err := new(Service).InstallAppUpdate(); err == nil {
		t.Fatal("installing without a download must fail")
	}
}

func TestReplaceRunningExecutableSwapsFiles(t *testing.T) {
	dir := t.TempDir()
	exe := dir + string(os.PathSeparator) + "image-studio.exe"
	pkg := dir + string(os.PathSeparator) + "package.exe"
	if err := os.WriteFile(exe, []byte("old version"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(pkg, []byte("new version"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := replaceRunningExecutable(exe, pkg); err != nil {
		t.Fatal(err)
	}
	assertFileContent(t, exe, "new version")
	assertFileContent(t, exe+".old", "old version")
	if _, err := os.Stat(exe + ".new"); !os.IsNotExist(err) {
		t.Fatal("the staged copy must be moved into place")
	}
}

func TestReplaceRunningExecutableKeepsTheOriginalOnFailure(t *testing.T) {
	dir := t.TempDir()
	exe := dir + string(os.PathSeparator) + "image-studio.exe"
	if err := os.WriteFile(exe, []byte("old version"), 0o755); err != nil {
		t.Fatal(err)
	}
	err := replaceRunningExecutable(exe, dir+string(os.PathSeparator)+"missing.exe")
	if err == nil || appUpdateErrorMessage(err) != "无法写入程序所在的文件夹" {
		t.Fatalf("error = %v", err)
	}
	assertFileContent(t, exe, "old version")
}

func assertFileContent(t *testing.T, path, want string) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != want {
		t.Fatalf("%s = %q, want %q", path, data, want)
	}
}
