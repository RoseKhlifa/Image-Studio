package backend

import (
	"os"
	"os/exec"
	"path/filepath"
	goruntime "runtime"
	"strconv"
	"strings"
	"time"

	"github.com/yuanhua/image-gptcodex/pkg/client"
)

const (
	// appUpdateWaitPIDArg tells a freshly updated app which process it
	// replaces.
	appUpdateWaitPIDArg = "--image-studio-update-wait-pid"
	// appUpdateRenamedFromArg tells the app, started again under its new
	// file name, the name it had before (see renameAfterPortableUpdate).
	appUpdateRenamedFromArg = "--image-studio-update-renamed-from"
	appUpdateRelaunchWait   = 30 * time.Second
	// appUpdateStagingPrefix names temporary files and folders that updates
	// create next to the installed app.
	appUpdateStagingPrefix = ".image-studio-update-"
)

var (
	// Replaced in tests.
	appUpdateGOOS             = goruntime.GOOS
	appUpdateRunningVersion   = defaultAppUpdateRunningVersion
	startRenamedAppExecutable = startAppExecutable
	appUpdateExit             = os.Exit
)

// defaultAppUpdateRunningVersion is the version stamped into release builds;
// development builds have none.
func defaultAppUpdateRunningVersion() string {
	return normalizeReleaseVersion(client.Version)
}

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
	exe, err := appExecutablePath()
	if err != nil {
		return
	}
	removeAppUpdateLeftovers(exe)
	if from := commandLineArgValue(args, appUpdateRenamedFromArg); from != "" {
		// Already started again under the new name.
		recordAppUpdateRename(filepath.Base(from))
		return
	}
	renameAfterPortableUpdate(exe, args)
}

// renameAfterPortableUpdate gives a portable Windows build that an update
// replaced in place the new version's release name, then starts it again
// under that name, so Windows shows, pins and later updates the right file.
// If that start fails, this process carries on from the new path.
func renameAfterPortableUpdate(exe string, args []string) {
	version := appUpdateRunningVersion()
	if appUpdateGOOS != "windows" || version == "" {
		return
	}
	renamed := renameUpdatedPortableExecutable(exe, version, goruntime.GOARCH)
	if renamed == "" {
		return
	}
	from := filepath.Base(exe)
	renamedAppExecutable.Store(&renamed)
	recordAppUpdateRename(from)
	restart := append(argsWithout(args, appUpdateWaitPIDArg, appUpdateRenamedFromArg), appUpdateRelaunchArgs()...)
	restart = append(restart, appUpdateRenamedFromArg+"="+from)
	if err := startRenamedAppExecutable(renamed, restart); err != nil {
		println("Warning: could not restart under the new file name:", err.Error())
		return
	}
	appUpdateExit(0)
}

// argsWithout drops the given flags, in both --flag=value and --flag value
// form.
func argsWithout(args []string, flags ...string) []string {
	out := make([]string, 0, len(args))
	for i := 0; i < len(args); i++ {
		current := strings.TrimSpace(args[i])
		dropped := false
		for _, flag := range flags {
			if strings.HasPrefix(current, flag+"=") {
				dropped = true
			} else if current == flag {
				dropped = true
				i++
			}
		}
		if !dropped {
			out = append(out, args[i])
		}
	}
	return out
}

func startAppExecutable(exe string, args []string) error {
	cmd := exec.Command(exe, args...)
	cmd.Dir = filepath.Dir(exe)
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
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
