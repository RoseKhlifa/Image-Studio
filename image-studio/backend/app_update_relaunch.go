package backend

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	// appUpdateWaitPIDArg tells a freshly updated app which process it
	// replaces.
	appUpdateWaitPIDArg   = "--image-studio-update-wait-pid"
	appUpdateRelaunchWait = 30 * time.Second
	// appUpdateStagingPrefix names temporary files and folders that updates
	// create next to the installed app.
	appUpdateStagingPrefix = ".image-studio-update-"
)

// PrepareAppUpdateRelaunch runs in main before wails.Run. When an in-app
// update restarted the app, it waits for the previous process to exit so the
// single-instance lock is free again, then removes what the update left
// next to the app. Normal launches skip both: a second launch during an
// update must not touch the files that update is still working on.
func PrepareAppUpdateRelaunch(args []string) {
	raw := commandLineArgValue(args, appUpdateWaitPIDArg)
	if raw == "" {
		return
	}
	pid, err := strconv.Atoi(raw)
	if err != nil || pid <= 0 || pid == os.Getpid() {
		return
	}
	if !waitForProcessExit(pid, appUpdateRelaunchWait) {
		return
	}
	if exe, err := appExecutablePath(); err == nil {
		removeAppUpdateLeftovers(exe)
	}
}

// appUpdateRelaunchArgs are the arguments for the updated app's process.
func appUpdateRelaunchArgs() []string {
	return []string{appUpdateWaitPIDArg + "=" + strconv.Itoa(os.Getpid())}
}

// removeAppUpdateStaging deletes temporary update files and folders in dir.
func removeAppUpdateStaging(dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), appUpdateStagingPrefix) {
			_ = os.RemoveAll(filepath.Join(dir, entry.Name()))
		}
	}
}
