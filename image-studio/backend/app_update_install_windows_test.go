//go:build windows

package backend

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"

	"image-studio/shared/updater"
)

// TestReplaceRunningExecutableWhileItRuns checks the premise of portable
// updates on a real process: Windows refuses to overwrite a running
// executable but lets it be renamed aside.
func TestReplaceRunningExecutableWhileItRuns(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "image-studio.exe")
	if err := copyFileSynced(os.Args[0], exe, 0o755); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe, "-test.run=^TestHelperProcessSleep$")
	cmd.Env = append(os.Environ(), "IMAGE_STUDIO_TEST_HELPER_SLEEP=1", "IMAGE_STUDIO_TEST_HELPER_SLEEP_MS=20000")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	exited := make(chan struct{})
	go func() {
		_ = cmd.Wait()
		close(exited)
	}()
	defer func() {
		_ = cmd.Process.Kill()
		<-exited
	}()

	if err := os.WriteFile(exe, []byte("overwrite"), 0o755); err == nil {
		t.Fatal("expected Windows to refuse overwriting a running executable")
	}
	pkg := filepath.Join(dir, "package.exe")
	if err := os.WriteFile(pkg, []byte("new version"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := replaceRunningExecutable(exe, pkg); err != nil {
		t.Fatalf("replacing a running executable: %v", err)
	}
	assertFileContent(t, exe, "new version")

	// The renamed original is still in use until the process exits.
	if err := os.Remove(exe + ".old"); err == nil {
		t.Fatal("the running executable's backup should still be locked")
	}
	_ = cmd.Process.Kill()
	select {
	case <-exited:
	case <-time.After(10 * time.Second):
		t.Fatal("helper process did not exit")
	}
	removeAppUpdateLeftovers(exe)
	if _, err := os.Stat(exe + ".old"); !os.IsNotExist(err) {
		t.Fatal("the backup must be removed once the old process is gone")
	}
}

func writeTestInstaller(t *testing.T, content string) (string, updater.File) {
	t.Helper()
	pkg := filepath.Join(t.TempDir(), "image-studio-1.4.0-windows-installer.exe")
	if err := os.WriteFile(pkg, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	return pkg, updater.File{Name: filepath.Base(pkg), Size: int64(len(content)), SHA256: sha256Hex([]byte(content))}
}

type shellExecuteCall struct{ file, args, dir string }

// fakeShellExecute replaces the elevated launch, runs during inside it and
// returns result.
func fakeShellExecute(t *testing.T, during func(), result error) *[]shellExecuteCall {
	t.Helper()
	var calls []shellExecuteCall
	original := shellExecuteAppUpdateInstaller
	shellExecuteAppUpdateInstaller = func(file, args, dir string) error {
		calls = append(calls, shellExecuteCall{file: file, args: args, dir: dir})
		if during != nil {
			during()
		}
		return result
	}
	t.Cleanup(func() {
		shellExecuteAppUpdateInstaller = original
		if heldAppUpdateInstaller != nil {
			heldAppUpdateInstaller.Close()
			heldAppUpdateInstaller = nil
		}
	})
	return &calls
}

func assertPackageLocked(t *testing.T, pkg string) {
	t.Helper()
	if err := os.WriteFile(pkg, []byte("swapped"), 0o644); err == nil {
		t.Fatal("the installer package must not be writable")
	}
	if err := os.Rename(pkg, pkg+".moved"); err == nil {
		t.Fatal("the installer package must not be movable")
	}
}

func assertPackageReleased(t *testing.T, pkg string) {
	t.Helper()
	if err := os.Rename(pkg, pkg+".moved"); err != nil {
		t.Fatalf("the installer package should be released: %v", err)
	}
}

func TestRunAppUpdateInstallerStartsTheVerifiedPackage(t *testing.T) {
	pkg, file := writeTestInstaller(t, "installer")
	calls := fakeShellExecute(t, func() { assertPackageLocked(t, pkg) }, nil)

	if err := runAppUpdateInstaller(pkg, file, `C:\Program Files\YuanHua\Image Studio`); err != nil {
		t.Fatal(err)
	}
	want := shellExecuteCall{file: pkg, args: `/S /UPDATE /D=C:\Program Files\YuanHua\Image Studio`, dir: filepath.Dir(pkg)}
	if len(*calls) != 1 || (*calls)[0] != want {
		t.Fatalf("calls = %+v", *calls)
	}
	// The package stays locked until the app exits.
	assertPackageLocked(t, pkg)
	assertFileContent(t, pkg, "installer")
}

func TestRunAppUpdateInstallerRejectsAChangedPackage(t *testing.T) {
	for name, change := range map[string]func(*updater.File){
		"hash":    func(f *updater.File) { f.SHA256 = sha256Hex([]byte("other")) },
		"shorter": func(f *updater.File) { f.Size++ },
		"longer":  func(f *updater.File) { f.Size-- },
	} {
		t.Run(name, func(t *testing.T) {
			pkg, file := writeTestInstaller(t, "installer")
			change(&file)
			calls := fakeShellExecute(t, nil, nil)
			if err := runAppUpdateInstaller(pkg, file, `C:\Image Studio`); !errors.Is(err, errAppUpdatePackageChanged) {
				t.Fatalf("error = %v", err)
			}
			if len(*calls) != 0 || heldAppUpdateInstaller != nil {
				t.Fatal("a changed package must not be started or kept open")
			}
			assertPackageReleased(t, pkg)
		})
	}
	t.Run("missing", func(t *testing.T) {
		calls := fakeShellExecute(t, nil, nil)
		err := runAppUpdateInstaller(filepath.Join(t.TempDir(), "missing.exe"), updater.File{Size: 1}, `C:\Image Studio`)
		if !errors.Is(err, errAppUpdatePackageChanged) || len(*calls) != 0 {
			t.Fatalf("error = %v, calls = %d", err, len(*calls))
		}
	})
}

func TestRunAppUpdateInstallerReportsADeclinedPrompt(t *testing.T) {
	pkg, file := writeTestInstaller(t, "installer")
	fakeShellExecute(t, nil, windows.ERROR_CANCELLED)

	err := runAppUpdateInstaller(pkg, file, `C:\Image Studio`)
	if appUpdateErrorMessage(err) != "已取消：安装更新需要管理员权限" || !errors.Is(err, windows.ERROR_CANCELLED) {
		t.Fatalf("error = %v", err)
	}
	if heldAppUpdateInstaller != nil {
		t.Fatal("a package that was not started must not be kept open")
	}
	assertPackageReleased(t, pkg)
}

func TestShellExecuteStartsAProgram(t *testing.T) {
	dir := t.TempDir()
	marker := filepath.Join(dir, "started.txt")
	cmd := filepath.Join(os.Getenv("SystemRoot"), "System32", "cmd.exe")
	if err := shellExecute("open", cmd, `/c echo started>"`+marker+`"`, dir, windows.SW_HIDE); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(10 * time.Second)
	for {
		data, err := os.ReadFile(marker)
		if err == nil && strings.HasPrefix(string(data), "started") {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("the program did not run: %v", err)
		}
		time.Sleep(50 * time.Millisecond)
	}
}
