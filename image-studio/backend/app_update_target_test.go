package backend

import (
	"path/filepath"
	"testing"

	"image-studio/shared/updater"
)

type fakeInstallProbe struct {
	files    map[string]bool
	readOnly map[string]bool
	env      map[string]string
}

func (f fakeInstallProbe) probe() installProbe {
	return installProbe{
		exists:   func(p string) bool { return f.files[p] },
		writable: func(dir string) bool { return !f.readOnly[dir] },
		getenv:   func(key string) string { return f.env[key] },
	}
}

func TestWindowsInstallTarget(t *testing.T) {
	installDir := filepath.Join(`C:\Program Files`, "YuanHua", "Image Studio")
	installedExe := filepath.Join(installDir, "image-studio.exe")
	installed := fakeInstallProbe{files: map[string]bool{filepath.Join(installDir, "uninstall.exe"): true}}
	// Build paths with filepath so the folder lookups also match when the
	// test runs on macOS or Linux, where \ is not a separator.
	lockedDir := filepath.Join(`C:\`, "Locked")

	cases := []struct {
		name   string
		exe    string
		goarch string
		probe  fakeInstallProbe
		want   updater.Target
	}{
		{"installer", installedExe, "amd64", installed, updater.Target{Kind: updater.KindWindowsInstaller, FileKey: updater.FileWindowsInstaller}},
		{"installer arm64", installedExe, "arm64", installed, updater.Target{Kind: updater.KindWindowsInstaller, FileKey: updater.FileWindowsInstaller}},
		{"installer case-insensitive", filepath.Join(installDir, "Image-Studio.EXE"), "amd64", installed, updater.Target{Kind: updater.KindWindowsInstaller, FileKey: updater.FileWindowsInstaller}},
		{"portable amd64", `D:\Tools\image-studio-1.3.6-windows-amd64.exe`, "amd64", fakeInstallProbe{}, updater.Target{Kind: updater.KindWindowsPortable, FileKey: updater.FileWindowsAMD64}},
		{"portable arm64", `D:\Tools\image-studio.exe`, "arm64", fakeInstallProbe{}, updater.Target{Kind: updater.KindWindowsPortable, FileKey: updater.FileWindowsARM64}},
		{"renamed exe beside uninstaller is portable", filepath.Join(installDir, "studio.exe"), "amd64", installed, updater.Target{Kind: updater.KindWindowsPortable, FileKey: updater.FileWindowsAMD64}},
		{"portable read-only", filepath.Join(lockedDir, "image-studio.exe"), "amd64", fakeInstallProbe{readOnly: map[string]bool{lockedDir: true}}, updater.Target{Kind: updater.KindWindowsPortable, Reason: appUpdateReasonReadOnly}},
		{"portable 386", `D:\Tools\image-studio.exe`, "386", fakeInstallProbe{}, updater.Target{Kind: updater.KindWindowsPortable, Reason: appUpdateReasonArch}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := windowsInstallTarget(tc.exe, tc.goarch, tc.probe.probe()); got != tc.want {
				t.Fatalf("windowsInstallTarget(%q) = %+v, want %+v", tc.exe, got, tc.want)
			}
		})
	}
}

func TestMacOSInstallTarget(t *testing.T) {
	cases := []struct {
		name  string
		exe   string
		probe fakeInstallProbe
		want  updater.Target
	}{
		{"applications", "/Applications/Image Studio.app/Contents/MacOS/image-studio", fakeInstallProbe{}, updater.Target{Kind: updater.KindMacOS, FileKey: updater.FileMacOSUniversal}},
		{"user applications", "/Users/me/Applications/Image Studio.app/Contents/MacOS/image-studio", fakeInstallProbe{}, updater.Target{Kind: updater.KindMacOS, FileKey: updater.FileMacOSUniversal}},
		{"translocated", "/private/var/folders/xy/T/AppTranslocation/ABCD/d/Image Studio.app/Contents/MacOS/image-studio", fakeInstallProbe{}, updater.Target{Kind: updater.KindMacOS, Reason: appUpdateReasonTranslocated}},
		{"read-only parent", "/Applications/Image Studio.app/Contents/MacOS/image-studio", fakeInstallProbe{readOnly: map[string]bool{"/Applications": true}}, updater.Target{Kind: updater.KindMacOS, Reason: appUpdateReasonReadOnly}},
		{"bare binary", "/usr/local/bin/image-studio", fakeInstallProbe{}, updater.Target{Kind: updater.KindMacOS, Reason: appUpdateReasonUnknownLocation}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := macOSInstallTarget(tc.exe, tc.probe.probe()); got != tc.want {
				t.Fatalf("macOSInstallTarget(%q) = %+v, want %+v", tc.exe, got, tc.want)
			}
		})
	}
}

func TestLinuxInstallTarget(t *testing.T) {
	cases := []struct {
		name   string
		goarch string
		probe  fakeInstallProbe
		want   updater.Target
	}{
		{"amd64", "amd64", fakeInstallProbe{}, updater.Target{Kind: updater.KindLinux, FileKey: updater.FileLinuxAMD64}},
		{"arm64", "arm64", fakeInstallProbe{}, updater.Target{Kind: updater.KindLinux, FileKey: updater.FileLinuxARM64}},
		{"riscv64", "riscv64", fakeInstallProbe{}, updater.Target{Kind: updater.KindLinux, Reason: appUpdateReasonArch}},
		{"read-only", "amd64", fakeInstallProbe{readOnly: map[string]bool{"/opt/image-studio": true}}, updater.Target{Kind: updater.KindLinux, Reason: appUpdateReasonReadOnly}},
		{"appimage", "amd64", fakeInstallProbe{env: map[string]string{"APPIMAGE": "/home/me/Image.AppImage"}}, updater.Target{Kind: updater.KindLinux, Reason: appUpdateReasonSandboxed}},
		{"flatpak", "amd64", fakeInstallProbe{env: map[string]string{"FLATPAK_ID": "ink.imagestudio"}}, updater.Target{Kind: updater.KindLinux, Reason: appUpdateReasonSandboxed}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := linuxInstallTarget("/opt/image-studio/image-studio", tc.goarch, tc.probe.probe()); got != tc.want {
				t.Fatalf("linuxInstallTarget = %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestDirWritable(t *testing.T) {
	dir := t.TempDir()
	if !dirWritable(dir) {
		t.Fatal("a temp dir must be writable")
	}
	if dirWritable(filepath.Join(dir, "missing")) {
		t.Fatal("a missing dir is not writable")
	}
	entries, err := filepath.Glob(filepath.Join(dir, ".image-studio-write-check-*"))
	if err != nil || len(entries) != 0 {
		t.Fatalf("the write check must clean up after itself: %v %v", entries, err)
	}
}
