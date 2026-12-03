//go:build windows

package backend

import (
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"

	"image-studio/shared/updater"
)

var procGetCurrentPackageFullName = windows.NewLazySystemDLL("kernel32.dll").NewProc("GetCurrentPackageFullName")

func platformAppInstallTarget() updater.Target {
	if windowsRunningAsPackage() {
		return updater.Target{Kind: updater.KindWindowsStore, Reason: appUpdateReasonMSIX}
	}
	exe, err := appExecutablePath()
	if err != nil {
		return updater.Target{Kind: updater.KindUnknown, Reason: appUpdateReasonUnknownLocation}
	}
	return windowsInstallTarget(exe, runtime.GOARCH, hostInstallProbe())
}

// windowsRunningAsPackage reports whether the app has MSIX package identity.
// Asking for the name with an empty buffer returns ERROR_INSUFFICIENT_BUFFER
// for packaged processes and APPMODEL_ERROR_NO_PACKAGE otherwise.
func windowsRunningAsPackage() bool {
	if procGetCurrentPackageFullName.Find() != nil {
		return false
	}
	var length uint32
	r, _, _ := procGetCurrentPackageFullName.Call(uintptr(unsafe.Pointer(&length)), 0)
	return windows.Errno(r) == windows.ERROR_INSUFFICIENT_BUFFER
}
