//go:build linux

package backend

import "path/filepath"

func removeAppUpdateLeftovers(exe string) {
	removeAppUpdateStaging(filepath.Dir(exe))
}
