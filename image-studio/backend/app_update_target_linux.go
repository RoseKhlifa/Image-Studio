//go:build linux

package backend

import (
	"runtime"

	"image-studio/shared/updater"
)

func platformAppInstallTarget() updater.Target {
	exe, err := appExecutablePath()
	if err != nil {
		return updater.Target{Kind: updater.KindLinux, Reason: appUpdateReasonUnknownLocation}
	}
	return linuxInstallTarget(exe, runtime.GOARCH, hostInstallProbe())
}
