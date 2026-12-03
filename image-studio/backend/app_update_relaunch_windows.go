//go:build windows

package backend

import (
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows"
)

// waitForProcessExit reports whether pid is gone within timeout.
func waitForProcessExit(pid int, timeout time.Duration) bool {
	handle, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		// The process already exited.
		return true
	}
	defer windows.CloseHandle(handle)
	event, err := windows.WaitForSingleObject(handle, uint32(timeout/time.Millisecond))
	return err == nil && event == windows.WAIT_OBJECT_0
}

// removeAppUpdateLeftovers deletes the previous executable that a portable
// update renamed aside and a new copy an interrupted update did not move
// into place.
func removeAppUpdateLeftovers(exe string) {
	_ = os.Remove(exe + ".old")
	_ = os.Remove(exe + ".new")
	if matches, err := filepath.Glob(exe + ".old-*"); err == nil {
		for _, match := range matches {
			_ = os.Remove(match)
		}
	}
}
