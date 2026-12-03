//go:build linux

package backend

import (
	"os/exec"
	"path/filepath"
	"syscall"

	"image-studio/shared/updater"
)

func platformInstallAppUpdatePackage(offer *appUpdateOffer, pkg string) error {
	if offer.kind != updater.KindLinux {
		return errAppUpdateUnsupported
	}
	exe, err := appExecutablePath()
	if err != nil {
		return newAppUpdateError("无法确定程序所在位置", err)
	}
	if err := installLinuxExecutable(pkg, exe); err != nil {
		return err
	}
	startUpdatedLinuxExecutable(exe)
	return nil
}

// startUpdatedLinuxExecutable starts the new version in its own session so
// it outlives this process; it waits for this process to exit. The update is
// already in place, so a failed launch only means the user has to start the
// app again.
func startUpdatedLinuxExecutable(exe string) {
	cmd := exec.Command(exe, appUpdateRelaunchArgs()...)
	cmd.Dir = filepath.Dir(exe)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := cmd.Start(); err != nil {
		println("Warning: could not restart the updated app:", err.Error())
		return
	}
	_ = cmd.Process.Release()
}
