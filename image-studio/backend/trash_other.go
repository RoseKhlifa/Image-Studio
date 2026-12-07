//go:build !windows && !darwin

package backend

import (
	"os"
	"time"
)

// Linux 和其他类 Unix 系统按 freedesktop 规范处理：移到 $XDG_DATA_HOME/Trash
// （默认 ~/.local/share/Trash）的 files 下，并写上 info/*.trashinfo。
func moveToTrash(path string) error {
	home, err := os.UserHomeDir()
	if err != nil {
		home = ""
	}
	trashDir, err := xdgTrashDir(os.Getenv("XDG_DATA_HOME"), home)
	if err != nil {
		return err
	}
	_, err = trashItemInDir(path, trashDir, time.Now())
	return err
}
