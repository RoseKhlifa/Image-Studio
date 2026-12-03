package backend

import (
	"path/filepath"
	"strings"
)

// lowDiskSpaceBytes is where the app starts warning. Below it new images and
// history writes may fail, and the webview may evict its own storage.
const lowDiskSpaceBytes uint64 = 1 << 30

// StorageVolume is the free space of the disk holding one of the app's folders.
type StorageVolume struct {
	Path       string `json:"path"`
	FreeBytes  uint64 `json:"freeBytes"`
	TotalBytes uint64 `json:"totalBytes"`
	Low        bool   `json:"low"`
}

// StorageStatus covers the data folder (library, WebView data) and the
// output folder, which can be on another disk.
type StorageStatus struct {
	Volumes       []StorageVolume `json:"volumes"`
	LowSpaceBytes uint64          `json:"lowSpaceBytes"`
	Low           bool            `json:"low"`
}

// diskUsage reports free and total bytes of the disk holding path, plus an
// id that is the same for every path on that disk.
type diskUsageFunc func(path string) (free, total uint64, volume string, err error)

func (s *Service) StorageStatus() (StorageStatus, error) {
	paths := make([]string, 0, 2)
	if root, err := platformStableDataRoot(); err == nil {
		paths = append(paths, root)
	}
	if root, err := s.resolvedOutputDir(); err == nil {
		paths = append(paths, root)
	}
	return storageStatusFor(paths, diskUsage), nil
}

func storageStatusFor(paths []string, usage diskUsageFunc) StorageStatus {
	status := StorageStatus{Volumes: []StorageVolume{}, LowSpaceBytes: lowDiskSpaceBytes}
	seen := map[string]bool{}
	for _, path := range paths {
		path = strings.TrimSpace(path)
		if path == "" {
			continue
		}
		if abs, err := filepath.Abs(path); err == nil {
			path = abs
		}
		free, total, volume, err := usage(path)
		if err != nil {
			continue
		}
		if seen[volume] {
			continue
		}
		seen[volume] = true
		entry := StorageVolume{Path: path, FreeBytes: free, TotalBytes: total, Low: free < lowDiskSpaceBytes}
		status.Low = status.Low || entry.Low
		status.Volumes = append(status.Volumes, entry)
	}
	return status
}
