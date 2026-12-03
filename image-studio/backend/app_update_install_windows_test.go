//go:build windows

package backend

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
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
