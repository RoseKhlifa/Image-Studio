//go:build darwin

package backend

import "image-studio/shared/updater"

func platformAppInstallTarget() updater.Target {
	exe, err := appExecutablePath()
	if err != nil {
		return updater.Target{Kind: updater.KindMacOS, Reason: appUpdateReasonUnknownLocation}
	}
	return macOSInstallTarget(exe, hostInstallProbe())
}
