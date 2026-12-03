//go:build darwin

package backend

import (
	"os"
	"path/filepath"
)

// macOSBundleBackupPath is where an update moves the previous app bundle
// until the new version has started.
func macOSBundleBackupPath(bundle string) string {
	return filepath.Join(filepath.Dir(bundle), "."+filepath.Base(bundle)+".old")
}

func removeAppUpdateLeftovers(exe string) {
	bundle, ok := macOSBundleForExecutable(exe)
	if !ok {
		return
	}
	_ = os.RemoveAll(macOSBundleBackupPath(bundle))
	removeAppUpdateStaging(filepath.Dir(bundle))
}
