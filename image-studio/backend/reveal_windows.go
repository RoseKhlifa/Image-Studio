//go:build windows

package backend

import (
	"os/exec"
	"syscall"
)

// Explorer parses its own command line: /select, has to be followed directly
// by the quoted path, which exec.Command's argument quoting cannot produce.
// revealTarget has already rejected quotes and control characters.
func revealInFileManager(path string) error {
	cmd := exec.Command("explorer.exe")
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + path + `"`}
	if err := cmd.Start(); err != nil {
		return err
	}
	// Explorer exits non-zero even on success; only reap the process.
	go func() { _ = cmd.Wait() }()
	return nil
}
