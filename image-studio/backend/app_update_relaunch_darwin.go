//go:build darwin

package backend

import "path/filepath"

func removeAppUpdateLeftovers(exe string) {
	bundle, ok := macOSBundleForExecutable(exe)
	if !ok {
		return
	}
	removeMacOSBundleBackups(bundle)
	removeAppUpdateStaging(filepath.Dir(bundle))
}
