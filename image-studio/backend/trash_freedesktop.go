package backend

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// freedesktop.org 的回收站规范（Trash specification）：文件移进 <trash>/files，
// 同时在 <trash>/info 写一个同名的 .trashinfo 记下它原来在哪、什么时候删的，
// 这样文件管理器里的「还原」才能用。
//
// 这里的函数不带构建标签、回收站目录当参数传进来，所以在任何系统上都能跑测试；
// 真正去算目录位置的是 trash_other.go。

const (
	trashFilesDirName = "files"
	trashInfoDirName  = "info"
	trashInfoSuffix   = ".trashinfo"
	// 同名文件最多试这么多个后缀，再找不到空名字就报失败。
	maxTrashNameAttempts = 1000
)

// xdgTrashDir 按规范算出回收站目录：$XDG_DATA_HOME/Trash，没设过这个变量时用
// $HOME/.local/share/Trash。两个都没有就返回错误，调用方据此报失败、不动文件。
func xdgTrashDir(xdgDataHome, home string) (string, error) {
	if dir := strings.TrimSpace(xdgDataHome); dir != "" && filepath.IsAbs(dir) {
		return filepath.Join(dir, "Trash"), nil
	}
	if dir := strings.TrimSpace(home); dir != "" {
		return filepath.Join(dir, ".local", "share", "Trash"), nil
	}
	return "", fmt.Errorf("找不到回收站目录（HOME 和 XDG_DATA_HOME 都没有设置）")
}

// trashInfoContents 拼出 .trashinfo 的内容。原路径按规范做百分号转义，
// 删除时间用本地时间。
func trashInfoContents(originalPath string, deletedAt time.Time) string {
	return "[Trash Info]\nPath=" + encodeTrashInfoPath(originalPath) +
		"\nDeletionDate=" + deletedAt.Format("2006-01-02T15:04:05") + "\n"
}

// encodeTrashInfoPath 按 RFC 2396 的 unreserved 字符集转义路径，分隔符 / 保持原样。
func encodeTrashInfoPath(path string) string {
	var b strings.Builder
	for i := 0; i < len(path); i++ {
		c := path[i]
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9':
			b.WriteByte(c)
		case c == '-' || c == '_' || c == '.' || c == '!' || c == '~' || c == '*' || c == '\'' || c == '(' || c == ')' || c == '/':
			b.WriteByte(c)
		default:
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}

// trashCandidateName 给第 attempt 次尝试拼名字：第一次就用原名，之后加 -2、-3。
func trashCandidateName(base string, attempt int) string {
	if attempt <= 1 {
		return base
	}
	ext := filepath.Ext(base)
	return fmt.Sprintf("%s-%d%s", strings.TrimSuffix(base, ext), attempt, ext)
}

// trashItemInDir 把 path 移进 trashDir。成功后返回它在 files 里的新路径。
//
// 先用 O_EXCL 建 info 文件占住名字（规范要求，免得两个程序同时用同一个名字），
// 再移文件；移不过去（比如和回收站不在同一个分区）就把 info 文件删掉、报错返回，
// 原文件留在原地，绝不改成永久删除。
func trashItemInDir(path, trashDir string, deletedAt time.Time) (string, error) {
	absPath, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	info, err := os.Lstat(absPath)
	if err != nil {
		return "", err
	}
	if info.IsDir() {
		return "", fmt.Errorf("%s 是文件夹，不处理", filepath.Base(absPath))
	}
	filesDir := filepath.Join(trashDir, trashFilesDirName)
	infoDir := filepath.Join(trashDir, trashInfoDirName)
	for _, dir := range []string{filesDir, infoDir} {
		if err := os.MkdirAll(dir, secureDirMode); err != nil {
			return "", fmt.Errorf("回收站目录不可用:%w", err)
		}
	}
	base := filepath.Base(absPath)
	if base == "." || base == string(filepath.Separator) {
		return "", fmt.Errorf("路径无效:%s", path)
	}
	for attempt := 1; attempt <= maxTrashNameAttempts; attempt++ {
		name := trashCandidateName(base, attempt)
		target := filepath.Join(filesDir, name)
		// files 里已经有同名的（info 文件丢了的残留），换下一个名字。
		if _, err := os.Lstat(target); err == nil {
			continue
		}
		infoPath := filepath.Join(infoDir, name+trashInfoSuffix)
		file, err := os.OpenFile(infoPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, secureFileMode)
		if os.IsExist(err) {
			continue
		}
		if err != nil {
			return "", fmt.Errorf("回收站记录写不进去:%w", err)
		}
		_, writeErr := file.WriteString(trashInfoContents(absPath, deletedAt))
		closeErr := file.Close()
		if writeErr != nil || closeErr != nil {
			_ = os.Remove(infoPath)
			if writeErr != nil {
				return "", fmt.Errorf("回收站记录写不进去:%w", writeErr)
			}
			return "", fmt.Errorf("回收站记录写不进去:%w", closeErr)
		}
		if err := os.Rename(absPath, target); err != nil {
			_ = os.Remove(infoPath)
			return "", fmt.Errorf("没能把 %s 移到回收站（可能和回收站不在同一个分区）:%w", base, err)
		}
		return target, nil
	}
	return "", fmt.Errorf("回收站里 %s 这个名字已经被占满了", base)
}
