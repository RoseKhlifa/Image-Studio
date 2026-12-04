//go:build !windows && !darwin

package backend

import (
	"os/exec"
	"path/filepath"
)

// File managers on Linux have no common "select this file" flag, so open the
// folder that contains it.
func revealInFileManager(path string) error {
	cmd := exec.Command("xdg-open", filepath.Dir(path))
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
