//go:build !windows && !darwin && !linux

package backend

import "image-studio/shared/updater"

func platformAppInstallTarget() updater.Target {
	return updater.Target{Kind: updater.KindUnknown, Reason: appUpdateReasonUnsupportedOS}
}
