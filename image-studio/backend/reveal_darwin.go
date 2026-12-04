//go:build darwin

package backend

import "os/exec"

// open -R selects the file in a Finder window.
func revealInFileManager(path string) error {
	cmd := exec.Command("open", "-R", path)
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
