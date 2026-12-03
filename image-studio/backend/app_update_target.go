package backend

import (
	"os"
	"path"
	"path/filepath"
	"strings"

	"image-studio/shared/updater"
)

// Reasons shown when the running copy cannot update itself in-app.
const (
	appUpdateReasonUnknownLocation = "无法确定程序所在位置，请前往下载页更新"
	appUpdateReasonReadOnly        = "没有权限写入程序所在的文件夹，请前往下载页更新"
	appUpdateReasonMSIX            = "MSIX 安装的版本请下载新的 MSIX 安装包更新"
	appUpdateReasonArch            = "当前系统架构没有对应的更新包，请前往下载页更新"
	appUpdateReasonTranslocated    = "请先把 Image Studio 拖到“应用程序”文件夹，再使用应用内更新"
	appUpdateReasonSandboxed       = "当前的打包方式请通过对应的应用商店或下载页更新"
	appUpdateReasonUnsupportedOS   = "当前系统暂不支持应用内更新，请前往下载页更新"

	// windowsInstalledExeName is the executable name the NSIS installer writes.
	windowsInstalledExeName = "image-studio.exe"
)

// installProbe abstracts the file system and environment so install-kind
// detection can be tested for every platform on any host.
type installProbe struct {
	exists   func(string) bool
	writable func(string) bool
	getenv   func(string) string
}

func hostInstallProbe() installProbe {
	return installProbe{exists: pathExists, writable: dirWritable, getenv: os.Getenv}
}

// detectAppInstallTarget is replaced in tests.
var detectAppInstallTarget = platformAppInstallTarget

// windowsInstallTarget classifies a Windows executable: NSIS installs keep
// uninstall.exe next to image-studio.exe; anything else is the portable exe.
func windowsInstallTarget(exe, goarch string, probe installProbe) updater.Target {
	dir := filepath.Dir(exe)
	if strings.EqualFold(filepath.Base(exe), windowsInstalledExeName) && probe.exists(filepath.Join(dir, "uninstall.exe")) {
		return updater.Target{Kind: updater.KindWindowsInstaller, FileKey: updater.FileWindowsInstaller}
	}
	target := updater.Target{Kind: updater.KindWindowsPortable}
	switch goarch {
	case "amd64":
		target.FileKey = updater.FileWindowsAMD64
	case "arm64":
		target.FileKey = updater.FileWindowsARM64
	default:
		target.Reason = appUpdateReasonArch
		return target
	}
	if !probe.writable(dir) {
		target.FileKey, target.Reason = "", appUpdateReasonReadOnly
	}
	return target
}

// macOSInstallTarget accepts apps running from a writable .app bundle that
// Gatekeeper has not translocated to a read-only mount.
func macOSInstallTarget(exe string, probe installProbe) updater.Target {
	target := updater.Target{Kind: updater.KindMacOS}
	bundle, ok := macOSBundleForExecutable(exe)
	switch {
	case !ok:
		target.Reason = appUpdateReasonUnknownLocation
	case strings.Contains(bundle, "/AppTranslocation/"):
		target.Reason = appUpdateReasonTranslocated
	case !probe.writable(path.Dir(bundle)):
		target.Reason = appUpdateReasonReadOnly
	default:
		target.FileKey = updater.FileMacOSUniversal
	}
	return target
}

// macOSBundleForExecutable maps …/Name.app/Contents/MacOS/exe to the bundle.
func macOSBundleForExecutable(exe string) (string, bool) {
	macOSDir := path.Dir(exe)
	contents := path.Dir(macOSDir)
	bundle := path.Dir(contents)
	if path.Base(macOSDir) != "MacOS" || path.Base(contents) != "Contents" || path.Ext(bundle) != ".app" {
		return "", false
	}
	return bundle, true
}

// linuxInstallTarget accepts the plain binary from the release tarball.
// AppImage, Flatpak and Snap builds are updated by their own tooling.
func linuxInstallTarget(exe, goarch string, probe installProbe) updater.Target {
	target := updater.Target{Kind: updater.KindLinux}
	if probe.getenv("APPIMAGE") != "" || probe.getenv("FLATPAK_ID") != "" || probe.getenv("SNAP") != "" {
		target.Reason = appUpdateReasonSandboxed
		return target
	}
	switch goarch {
	case "amd64":
		target.FileKey = updater.FileLinuxAMD64
	case "arm64":
		target.FileKey = updater.FileLinuxARM64
	default:
		target.Reason = appUpdateReasonArch
		return target
	}
	if !probe.writable(path.Dir(exe)) {
		target.FileKey, target.Reason = "", appUpdateReasonReadOnly
	}
	return target
}

// appExecutablePath returns the running executable with symlinks resolved.
func appExecutablePath() (string, error) {
	if renamed := renamedAppExecutable.Load(); renamed != nil {
		return *renamed, nil
	}
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	return exe, nil
}

func pathExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// dirWritable reports whether a file can be created in dir.
func dirWritable(dir string) bool {
	f, err := os.CreateTemp(dir, ".image-studio-write-check-*")
	if err != nil {
		return false
	}
	name := f.Name()
	_ = f.Close()
	_ = os.Remove(name)
	return true
}
