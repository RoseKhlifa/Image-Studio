//go:build windows

package backend

import (
	"os/exec"
	"path/filepath"

	"image-studio/shared/updater"
)

func platformInstallAppUpdatePackage(offer *appUpdateOffer, pkg string) error {
	exe, err := appExecutablePath()
	if err != nil {
		return newAppUpdateError("无法确定程序所在位置", err)
	}
	switch offer.kind {
	case updater.KindWindowsPortable:
		if err := replaceRunningExecutable(exe, pkg); err != nil {
			return err
		}
		startUpdatedExecutable(exe)
		return nil
	}
	return errAppUpdateUnsupported
}

// startUpdatedExecutable launches the new version, which waits for this
// process to exit. The update is already in place, so a failed launch only
// means the user has to start the app again.
func startUpdatedExecutable(exe string) {
	cmd := exec.Command(exe, appUpdateRelaunchArgs()...)
	cmd.Dir = filepath.Dir(exe)
	if err := cmd.Start(); err != nil {
		println("Warning: could not restart the updated app:", err.Error())
		return
	}
	_ = cmd.Process.Release()
}
