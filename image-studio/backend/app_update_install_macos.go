package backend

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// The macOS update replaces the whole app bundle. This file holds the parts
// that do not need macOS, so they can be tested anywhere; extracting the
// archive and starting the new version live in app_update_install_darwin.go.

// macOSBundleBackupPath is where an update moves the previous app bundle
// until the new version has started.
func macOSBundleBackupPath(bundle string) string {
	return filepath.Join(filepath.Dir(bundle), "."+filepath.Base(bundle)+".old")
}

// installMacOSBundle extracts the update archive with extract into a staging
// folder next to bundle, so that the swap is a rename on the same volume,
// and replaces bundle with the app it contains. The bundle keeps its current
// name even if the user renamed it.
func installMacOSBundle(pkg, bundle string, extract func(pkg, dir string) error) error {
	staging, err := os.MkdirTemp(filepath.Dir(bundle), appUpdateStagingPrefix+"*")
	if err != nil {
		return newAppUpdateError("无法写入程序所在的文件夹", err)
	}
	defer os.RemoveAll(staging)
	if err := extract(pkg, staging); err != nil {
		return newAppUpdateError("解压更新包失败", err)
	}
	staged, err := stagedMacOSBundle(staging)
	if err != nil {
		return newAppUpdateError("更新包内容不完整，请重新下载", err)
	}
	return swapMacOSBundle(bundle, staged)
}

// stagedMacOSBundle returns the only app bundle in dir after checking that
// it looks complete.
func stagedMacOSBundle(dir string) (string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	var bundle string
	for _, entry := range entries {
		if !entry.IsDir() || filepath.Ext(entry.Name()) != ".app" {
			continue
		}
		if bundle != "" {
			return "", errors.New("the archive contains more than one app")
		}
		bundle = filepath.Join(dir, entry.Name())
	}
	if bundle == "" {
		return "", errors.New("the archive contains no app")
	}
	for _, required := range []string{"Contents/Info.plist", "Contents/MacOS"} {
		if _, err := os.Stat(filepath.Join(bundle, filepath.FromSlash(required))); err != nil {
			return "", err
		}
	}
	return bundle, nil
}

// swapMacOSBundle moves the running bundle aside and staged into its place.
// The running process is not affected by the move. Any failure leaves the
// original bundle in place.
func swapMacOSBundle(bundle, staged string) error {
	backup := macOSBundleBackupPath(bundle)
	if err := os.RemoveAll(backup); err != nil {
		// A backup that belongs to another user may not be removable.
		backup = fmt.Sprintf("%s-%d", backup, time.Now().UnixNano())
	}
	if err := os.Rename(bundle, backup); err != nil {
		return newAppUpdateError("无法替换正在运行的程序", err)
	}
	if err := os.Rename(staged, bundle); err != nil {
		if restoreErr := os.Rename(backup, bundle); restoreErr != nil {
			return newAppUpdateError("替换程序失败，原程序也没能恢复，请重新下载安装", fmt.Errorf("%v; restore: %v", err, restoreErr))
		}
		return newAppUpdateError("无法替换正在运行的程序", err)
	}
	return nil
}

// removeMacOSBundleBackups deletes the bundles earlier updates moved aside.
func removeMacOSBundleBackups(bundle string) {
	backup := macOSBundleBackupPath(bundle)
	_ = os.RemoveAll(backup)
	dir := filepath.Dir(backup)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	prefix := filepath.Base(backup) + "-"
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), prefix) {
			_ = os.RemoveAll(filepath.Join(dir, entry.Name()))
		}
	}
}
