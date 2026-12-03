//go:build windows

package backend

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"syscall"

	"golang.org/x/sys/windows"

	"image-studio/shared/updater"
)

var (
	// Replaced in tests.
	shellExecuteAppUpdateInstaller = shellExecuteElevated

	// heldAppUpdateInstaller keeps the started installer's package open until
	// this process exits; see runAppUpdateInstaller.
	heldAppUpdateInstaller *os.File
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
	case updater.KindWindowsInstaller:
		return runAppUpdateInstaller(pkg, offer.file, filepath.Dir(exe))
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

// runAppUpdateInstaller starts the downloaded installer as administrator in
// its silent update mode (see build/windows/installer/update_mode.nsh); it
// waits for this process to exit, installs into installDir and starts the
// new version. The package is opened without write or delete sharing and
// hashed through that handle, which stays open until this process exits, so
// nothing can swap the file that runs elevated after it was verified.
func runAppUpdateInstaller(pkg string, file updater.File, installDir string) error {
	f, err := openAppUpdatePackageLocked(pkg)
	if err != nil {
		return fmt.Errorf("%w: %v", errAppUpdatePackageChanged, err)
	}
	if err := verifyAppUpdatePackageContent(f, file); err != nil {
		f.Close()
		return err
	}
	if err := shellExecuteAppUpdateInstaller(pkg, appUpdateInstallerArgs(installDir), filepath.Dir(pkg)); err != nil {
		f.Close()
		if errors.Is(err, windows.ERROR_CANCELLED) {
			return newAppUpdateError("已取消：安装更新需要管理员权限", err)
		}
		return newAppUpdateError("无法启动安装程序", err)
	}
	heldAppUpdateInstaller = f
	return nil
}

// appUpdateInstallerArgs runs the installer silently in update mode. NSIS
// wants /D= last and unquoted, even when the folder contains spaces.
func appUpdateInstallerArgs(installDir string) string {
	return "/S /UPDATE /D=" + installDir
}

// openAppUpdatePackageLocked opens pkg for reading and keeps others from
// writing, renaming or deleting it until the file is closed.
func openAppUpdatePackageLocked(pkg string) (*os.File, error) {
	name, err := windows.UTF16PtrFromString(pkg)
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(name, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: pkg, Err: err}
	}
	return os.NewFile(uintptr(h), pkg), nil
}

// shellExecuteElevated starts file as administrator, which shows the UAC
// prompt; declining it returns ERROR_CANCELLED.
func shellExecuteElevated(file, args, dir string) error {
	return shellExecute("runas", file, args, dir, windows.SW_SHOWNORMAL)
}

func shellExecute(verb, file, args, dir string, show int32) error {
	verbPtr, err := windows.UTF16PtrFromString(verb)
	if err != nil {
		return err
	}
	filePtr, err := windows.UTF16PtrFromString(file)
	if err != nil {
		return err
	}
	argsPtr, err := windows.UTF16PtrFromString(args)
	if err != nil {
		return err
	}
	dirPtr, err := windows.UTF16PtrFromString(dir)
	if err != nil {
		return err
	}
	// ShellExecute may hand the work to shell extensions, which need COM on
	// the calling thread.
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	switch hr := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED|windows.COINIT_DISABLE_OLE1DDE); hr {
	case nil, syscall.Errno(1): // S_OK, S_FALSE
		defer windows.CoUninitialize()
	}
	return windows.ShellExecute(appUpdatePromptOwner(), verbPtr, filePtr, argsPtr, dirPtr, show)
}

// appUpdatePromptOwner returns the foreground window if it belongs to this
// process, so the UAC prompt opens in front of the app.
func appUpdatePromptOwner() windows.Handle {
	hwnd := windows.GetForegroundWindow()
	if hwnd == 0 {
		return 0
	}
	var pid uint32
	if _, err := windows.GetWindowThreadProcessId(hwnd, &pid); err != nil || pid != windows.GetCurrentProcessId() {
		return 0
	}
	return windows.Handle(hwnd)
}
