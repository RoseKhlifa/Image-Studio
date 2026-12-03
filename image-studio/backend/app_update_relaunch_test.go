package backend

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

// TestHelperProcessSleep is not a test: other tests run the test binary
// with this test selected as a short-lived child process.
func TestHelperProcessSleep(t *testing.T) {
	if os.Getenv("IMAGE_STUDIO_TEST_HELPER_SLEEP") != "1" {
		t.Skip("helper process only")
	}
	delay := time.Second
	if ms, err := strconv.Atoi(os.Getenv("IMAGE_STUDIO_TEST_HELPER_SLEEP_MS")); err == nil {
		delay = time.Duration(ms) * time.Millisecond
	}
	time.Sleep(delay)
	os.Exit(0)
}

func TestWaitForProcessExit(t *testing.T) {
	cmd := exec.Command(os.Args[0], "-test.run=^TestHelperProcessSleep$")
	cmd.Env = append(os.Environ(), "IMAGE_STUDIO_TEST_HELPER_SLEEP=1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		_ = cmd.Wait()
		close(done)
	}()
	if waitForProcessExit(cmd.Process.Pid, 50*time.Millisecond) {
		t.Fatal("reported a running process as exited")
	}
	if !waitForProcessExit(cmd.Process.Pid, 15*time.Second) {
		t.Fatal("did not notice the process exit")
	}
	<-done
}

func TestPrepareAppUpdateRelaunchIgnoresBadPIDs(t *testing.T) {
	start := time.Now()
	for _, args := range [][]string{
		nil,
		{"image-studio://import?token=x"},
		{appUpdateWaitPIDArg + "=abc"},
		{appUpdateWaitPIDArg + "=-4"},
		{appUpdateWaitPIDArg + "=" + strconv.Itoa(os.Getpid())},
	} {
		PrepareAppUpdateRelaunch(args)
	}
	if time.Since(start) > 5*time.Second {
		t.Fatal("bad or missing PIDs must not block startup")
	}
}

func TestAppUpdateRelaunchArgsCarryThisPID(t *testing.T) {
	args := appUpdateRelaunchArgs()
	if got := commandLineArgValue(args, appUpdateWaitPIDArg); got != strconv.Itoa(os.Getpid()) {
		t.Fatalf("relaunch args %v", args)
	}
}

func TestRemoveAppUpdateStagingOnlyTouchesUpdateFiles(t *testing.T) {
	dir := t.TempDir()
	keep := filepath.Join(dir, "Image Studio.app")
	stagingDir := filepath.Join(dir, appUpdateStagingPrefix+"123")
	stagingFile := filepath.Join(dir, appUpdateStagingPrefix+"456")
	for _, p := range []string{filepath.Join(keep, "Contents"), filepath.Join(stagingDir, "Image Studio.app")} {
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(stagingFile, []byte("partial"), 0o644); err != nil {
		t.Fatal(err)
	}
	removeAppUpdateStaging(dir)
	if _, err := os.Stat(keep); err != nil {
		t.Fatal("the installed app must stay")
	}
	for _, p := range []string{stagingDir, stagingFile} {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("%s was not removed", p)
		}
	}
}
