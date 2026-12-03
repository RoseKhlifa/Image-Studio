//go:build darwin

package backend

import (
	"context"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"image-studio/shared/updater"
)

func platformInstallAppUpdatePackage(offer *appUpdateOffer, pkg string) error {
	if offer.kind != updater.KindMacOS {
		return errAppUpdateUnsupported
	}
	exe, err := appExecutablePath()
	if err != nil {
		return newAppUpdateError("无法确定程序所在位置", err)
	}
	bundle, ok := macOSBundleForExecutable(exe)
	if !ok {
		return newAppUpdateError("无法确定程序所在位置", fmt.Errorf("%s is not inside an app bundle", exe))
	}
	if err := installMacOSBundle(pkg, bundle, extractMacOSUpdateArchive); err != nil {
		return err
	}
	startUpdatedMacOSApp(bundle)
	return nil
}

// extractMacOSUpdateArchive unpacks a zip made by ditto -c -k --keepParent,
// keeping extended attributes and the code signature intact.
func extractMacOSUpdateArchive(pkg, dir string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	out, err := exec.CommandContext(ctx, "/usr/bin/ditto", "-x", "-k", pkg, dir).CombinedOutput()
	if err != nil {
		return fmt.Errorf("ditto: %v: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// startUpdatedMacOSApp opens the new bundle as a second instance, which
// waits for this process to exit. The update is already in place, so a
// failed launch only means the user has to start the app again.
func startUpdatedMacOSApp(bundle string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	args := append([]string{"-n", bundle, "--args"}, appUpdateRelaunchArgs()...)
	if out, err := exec.CommandContext(ctx, "/usr/bin/open", args...).CombinedOutput(); err != nil {
		println("Warning: could not restart the updated app:", err.Error(), strings.TrimSpace(string(out)))
	}
}
