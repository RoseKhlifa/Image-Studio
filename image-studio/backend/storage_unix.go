//go:build !windows

package backend

import (
	"strconv"

	"golang.org/x/sys/unix"
)

func diskUsage(path string) (free, total uint64, volume string, err error) {
	var fs unix.Statfs_t
	if err := unix.Statfs(path, &fs); err != nil {
		return 0, 0, "", err
	}
	var st unix.Stat_t
	if err := unix.Stat(path, &st); err != nil {
		return 0, 0, "", err
	}
	blockSize := uint64(fs.Bsize)
	return uint64(fs.Bavail) * blockSize, uint64(fs.Blocks) * blockSize, strconv.FormatUint(uint64(st.Dev), 10), nil
}
