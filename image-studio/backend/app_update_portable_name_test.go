package backend

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"testing"
)

func TestPortableUpdateFileNameOnlyRenamesReleaseNames(t *testing.T) {
	for _, tc := range []struct {
		name, version, arch, want string
	}{
		{"image-studio-1.4.0-windows-amd64.exe", "1.4.2", "amd64", "image-studio-1.4.2-windows-amd64.exe"},
		{"image-studio-1.4.1-windows-arm64.exe", "1.4.2", "arm64", "image-studio-1.4.2-windows-arm64.exe"},
		{"Image-Studio-1.4.0-Windows-AMD64.EXE", "1.4.2", "amd64", "image-studio-1.4.2-windows-amd64.exe"},
		{"image-studio-1.3.4-ci.30.1+0f9cea06197e-windows-amd64.exe", "1.4.2", "amd64", "image-studio-1.4.2-windows-amd64.exe"},
		{"image-studio-1.4.1-windows-amd64.exe", "1.4.2-ci.3.1+abc", "amd64", "image-studio-1.4.2-ci.3.1+abc-windows-amd64.exe"},
		// Already the right name.
		{"image-studio-1.4.2-windows-amd64.exe", "1.4.2", "amd64", ""},
		{"image-studio-v1.4.2-windows-amd64.exe", "1.4.2", "amd64", ""},
		// Names the user chose, or not a release name at all.
		{"image-studio.exe", "1.4.2", "amd64", ""},
		{"Image Studio.exe", "1.4.2", "amd64", ""},
		{"image-studio-1.4.0-windows-amd64 (1).exe", "1.4.2", "amd64", ""},
		{"image-studio-latest-windows-amd64.exe", "1.4.2", "amd64", ""},
		{"image-studio-gio-1.4.0-windows-amd64.exe", "1.4.2", "amd64", ""},
		// The file says another architecture than the running build.
		{"image-studio-1.4.0-windows-arm64.exe", "1.4.2", "amd64", ""},
		// No usable running version.
		{"image-studio-1.4.0-windows-amd64.exe", "", "amd64", ""},
	} {
		if got := portableUpdateFileName(tc.name, tc.version, tc.arch); got != tc.want {
			t.Errorf("portableUpdateFileName(%q, %q, %q) = %q, want %q", tc.name, tc.version, tc.arch, got, tc.want)
		}
	}
}

func TestRenameUpdatedPortableExecutable(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "image-studio-1.4.0-windows-amd64.exe")
	writeTestFile(t, exe, "new version")
	renamed := renameUpdatedPortableExecutable(exe, "1.4.2", "amd64")
	if want := filepath.Join(dir, "image-studio-1.4.2-windows-amd64.exe"); renamed != want {
		t.Fatalf("renamed = %q, want %q", renamed, want)
	}
	assertFileContent(t, renamed, "new version")
	if _, err := os.Stat(exe); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the old name must be gone")
	}

	// A file that already has the new name is never replaced.
	other := filepath.Join(dir, "image-studio-1.4.1-windows-amd64.exe")
	writeTestFile(t, other, "another copy")
	taken := filepath.Join(dir, "image-studio-1.4.3-windows-amd64.exe")
	writeTestFile(t, taken, "downloaded by hand")
	if got := renameUpdatedPortableExecutable(other, "1.4.3", "amd64"); got != "" {
		t.Fatalf("renamed onto an existing file: %q", got)
	}
	assertFileContent(t, other, "another copy")
	assertFileContent(t, taken, "downloaded by hand")

	custom := filepath.Join(dir, "Image Studio.exe")
	writeTestFile(t, custom, "renamed by the user")
	if got := renameUpdatedPortableExecutable(custom, "1.4.2", "amd64"); got != "" {
		t.Fatalf("renamed a user-chosen name: %q", got)
	}
}

func TestRenameAfterPortableUpdateRestartsUnderTheNewName(t *testing.T) {
	t.Cleanup(resetAppUpdateRenameForTests)
	resetAppUpdateRenameForTests()
	appUpdateGOOS = "windows"
	appUpdateRunningVersion = func() string { return "1.4.2" }
	var started string
	var startedArgs []string
	startRenamedAppExecutable = func(exe string, args []string) error {
		started, startedArgs = exe, args
		return nil
	}
	exitCode := -1
	appUpdateExit = func(code int) { exitCode = code }

	dir := t.TempDir()
	arch := releaseTestArch(t)
	exe := filepath.Join(dir, "image-studio-1.4.0-windows-"+arch+".exe")
	writeTestFile(t, exe, "new version")
	renameAfterPortableUpdate(exe, []string{appUpdateWaitPIDArg + "=123", "--keep-me"})

	want := filepath.Join(dir, "image-studio-1.4.2-windows-"+arch+".exe")
	if started != want || exitCode != 0 {
		t.Fatalf("started %q (exit %d), want %q and exit 0", started, exitCode, want)
	}
	if got := commandLineArgValue(startedArgs, appUpdateWaitPIDArg); got != strconv.Itoa(os.Getpid()) {
		t.Fatalf("the new process must wait for this one: %v", startedArgs)
	}
	if got := commandLineArgValue(startedArgs, appUpdateRenamedFromArg); got != filepath.Base(exe) {
		t.Fatalf("renamed-from = %q in %v", got, startedArgs)
	}
	if len(startedArgs) != 3 || startedArgs[0] != "--keep-me" {
		t.Fatalf("other arguments must be kept once: %v", startedArgs)
	}
	if got, _ := appExecutablePath(); got != want {
		t.Fatalf("appExecutablePath = %q, want %q", got, want)
	}
	if got := appUpdateRenamedFromName(); got != filepath.Base(exe) {
		t.Fatalf("renamed from %q", got)
	}
}

func TestRenameAfterPortableUpdateCarriesOnWhenTheRestartFails(t *testing.T) {
	t.Cleanup(resetAppUpdateRenameForTests)
	resetAppUpdateRenameForTests()
	appUpdateGOOS = "windows"
	appUpdateRunningVersion = func() string { return "1.4.2" }
	startRenamedAppExecutable = func(string, []string) error { return errors.New("blocked") }
	appUpdateExit = func(int) { t.Fatal("must not exit when the restart failed") }

	dir := t.TempDir()
	arch := releaseTestArch(t)
	exe := filepath.Join(dir, "image-studio-1.4.0-windows-"+arch+".exe")
	writeTestFile(t, exe, "new version")
	renameAfterPortableUpdate(exe, nil)
	want := filepath.Join(dir, "image-studio-1.4.2-windows-"+arch+".exe")
	if got, _ := appExecutablePath(); got != want {
		t.Fatalf("appExecutablePath = %q, want %q", got, want)
	}
}

func TestRenameAfterPortableUpdateSkipsOtherPlatformsAndDevBuilds(t *testing.T) {
	t.Cleanup(resetAppUpdateRenameForTests)
	for _, tc := range []struct{ goos, version string }{{"darwin", "1.4.2"}, {"linux", "1.4.2"}, {"windows", ""}} {
		resetAppUpdateRenameForTests()
		appUpdateGOOS = tc.goos
		appUpdateRunningVersion = func() string { return tc.version }
		startRenamedAppExecutable = func(string, []string) error { t.Fatal("must not restart"); return nil }
		dir := t.TempDir()
		exe := filepath.Join(dir, "image-studio-1.4.0-windows-amd64.exe")
		writeTestFile(t, exe, "x")
		renameAfterPortableUpdate(exe, nil)
		assertFileContent(t, exe, "x")
	}
}

func TestArgsWithoutDropsBothFlagForms(t *testing.T) {
	got := argsWithout([]string{"a", appUpdateWaitPIDArg + "=1", appUpdateRenamedFromArg, "old.exe", "b"}, appUpdateWaitPIDArg, appUpdateRenamedFromArg)
	if len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("argsWithout = %v", got)
	}
}

func resetAppUpdateRenameForTests() {
	appUpdateGOOS = runtime.GOOS
	appUpdateRunningVersion = defaultAppUpdateRunningVersion
	startRenamedAppExecutable = startAppExecutable
	appUpdateExit = os.Exit
	renamedAppExecutable.Store(nil)
	appUpdateRenamedFrom.Store(nil)
}

// releaseTestArch is the running architecture, which release names cover
// only for amd64 and arm64.
func releaseTestArch(t *testing.T) string {
	t.Helper()
	if runtime.GOARCH != "amd64" && runtime.GOARCH != "arm64" {
		t.Skip("no Windows release build for " + runtime.GOARCH)
	}
	return runtime.GOARCH
}

func writeTestFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
		t.Fatal(err)
	}
}
