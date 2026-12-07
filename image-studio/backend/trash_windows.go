//go:build windows

package backend

import (
	"fmt"
	"path/filepath"
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	foDelete uint32 = 0x0003

	fofSilent          uint16 = 0x0004
	fofNoConfirmation  uint16 = 0x0010
	fofAllowUndo       uint16 = 0x0040
	fofNoErrorUI       uint16 = 0x0400
	fofWantNukeWarning uint16 = 0x4000
)

// SHFILEOPSTRUCTW。字段顺序和大小必须和 Windows 的结构体一致：
// fFlags 是 WORD，后面的 BOOL 占 4 字节，x64 上中间有填充，Go 的对齐规则算出来
// 的偏移和 C 的一致。
type shFileOpStructW struct {
	hwnd                  uintptr
	wFunc                 uint32
	pFrom                 *uint16
	pTo                   *uint16
	fFlags                uint16
	fAnyOperationsAborted int32
	hNameMappings         uintptr
	lpszProgressTitle     *uint16
}

var procSHFileOperationW = shell32.NewProc("SHFileOperationW")

// moveToTrash 把文件扔进 Windows 回收站。
//
// FOF_ALLOWUNDO 有个坑：所在分区没有回收站时（网络盘、FAT32 的 U 盘），
// 这个调用会直接永久删除。所以先看盘的类型，只处理本机固定硬盘上的文件，
// 其他盘一律报失败、文件留在原地。
func moveToTrash(path string) error {
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	if err := ensureRecycleBinVolume(abs); err != nil {
		return err
	}
	// 路径串要双 NUL 结尾：SHFileOperationW 收的是一串路径。
	from, err := windows.UTF16FromString(abs)
	if err != nil {
		return fmt.Errorf("路径无效:%w", err)
	}
	from = append(from, 0)
	op := shFileOpStructW{
		wFunc:  foDelete,
		pFrom:  &from[0],
		fFlags: fofAllowUndo | fofNoConfirmation | fofSilent | fofNoErrorUI | fofWantNukeWarning,
	}
	ret, _, _ := procSHFileOperationW.Call(uintptr(unsafe.Pointer(&op)))
	// 路径串要活到调用结束。
	runtime.KeepAlive(from)
	// 返回值是 shell 自己的错误码，不是 Win32 错误码；GetLastError 在这里没有意义。
	if ret != 0 {
		return fmt.Errorf("回收站拒绝了这个文件(代码 %d)", ret)
	}
	// 文件要被永久删除时 FOF_WANTNUKEWARNING 会问一句，用户点取消就走到这里。
	if op.fAnyOperationsAborted != 0 {
		return fmt.Errorf("没有移到回收站（操作被取消）")
	}
	return nil
}

// ensureRecycleBinVolume 只放过本机固定硬盘。拿不准的盘宁可报失败，也不能让
// FOF_ALLOWUNDO 把文件直接删掉。
func ensureRecycleBinVolume(path string) error {
	volume := filepath.VolumeName(path)
	if volume == "" {
		return fmt.Errorf("认不出 %s 在哪个分区，没有移动", filepath.Base(path))
	}
	root, err := windows.UTF16PtrFromString(volume + `\`)
	if err != nil {
		return fmt.Errorf("路径无效:%w", err)
	}
	switch windows.GetDriveType(root) {
	case windows.DRIVE_FIXED:
		return nil
	case windows.DRIVE_REMOTE:
		return fmt.Errorf("%s 在网络位置上，那里没有回收站，没有移动", filepath.Base(path))
	default:
		return fmt.Errorf("%s 所在的驱动器没有回收站，没有移动", filepath.Base(path))
	}
}
