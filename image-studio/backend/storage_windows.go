//go:build windows

package backend

import (
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows"
)

func diskUsage(path string) (free, total uint64, volume string, err error) {
	ptr, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return 0, 0, "", err
	}
	var available, size, totalFree uint64
	if err := windows.GetDiskFreeSpaceEx(ptr, &available, &size, &totalFree); err != nil {
		return 0, 0, "", err
	}
	volume = strings.ToUpper(filepath.VolumeName(path))
	if volume == "" {
		volume = path
	}
	return available, size, volume, nil
}
