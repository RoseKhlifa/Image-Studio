package backend

import (
	"archive/tar"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
)

// The Linux update replaces the single executable from the release archive.
// This file holds the parts that do not need Linux, so they can be tested
// anywhere; starting the new version lives in app_update_install_linux.go.

// linuxUpdateExecutable is the program inside the Linux release archive.
const linuxUpdateExecutable = "image-studio"

// installLinuxExecutable replaces exe with the program from the gzipped tar
// archive pkg. The program is written to a temporary file next to exe and
// renamed over it; the running process keeps using the old file, so this
// works while the app runs. Any failure leaves exe untouched.
func installLinuxExecutable(pkg, exe string) error {
	mode := os.FileMode(0o755)
	if info, err := os.Stat(exe); err == nil {
		mode = info.Mode().Perm() | 0o100
	}
	tmp, err := os.CreateTemp(filepath.Dir(exe), appUpdateStagingPrefix+"*")
	if err != nil {
		return newAppUpdateError("无法写入程序所在的文件夹", err)
	}
	staged := tmp.Name()
	err = extractTarGzFile(pkg, linuxUpdateExecutable, tmp)
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		_ = os.Remove(staged)
		return newAppUpdateError("解压更新包失败", err)
	}
	if err := os.Chmod(staged, mode); err != nil {
		_ = os.Remove(staged)
		return newAppUpdateError("无法写入程序所在的文件夹", err)
	}
	if err := os.Rename(staged, exe); err != nil {
		_ = os.Remove(staged)
		return newAppUpdateError("无法替换正在运行的程序", err)
	}
	return nil
}

// extractTarGzFile copies the regular file called name from the gzipped tar
// archive pkg to f and syncs it.
func extractTarGzFile(pkg, name string, f *os.File) error {
	in, err := os.Open(pkg)
	if err != nil {
		return err
	}
	defer in.Close()
	gz, err := gzip.NewReader(in)
	if err != nil {
		return err
	}
	defer gz.Close()
	archive := tar.NewReader(gz)
	for {
		header, err := archive.Next()
		if errors.Is(err, io.EOF) {
			return fmt.Errorf("%s is missing from the archive", name)
		}
		if err != nil {
			return err
		}
		if path.Clean(header.Name) != name {
			continue
		}
		if !header.FileInfo().Mode().IsRegular() {
			return fmt.Errorf("%s in the archive is not a regular file", name)
		}
		if _, err := io.Copy(f, archive); err != nil {
			return err
		}
		return f.Sync()
	}
}
