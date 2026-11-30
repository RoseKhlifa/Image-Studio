//go:build windows

package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	dwmwaSystemBackdropType = 38
	dwmsbtMainWindow        = 2

	swpNoSize       = 0x0001
	swpNoMove       = 0x0002
	swpNoZOrder     = 0x0004
	swpNoActivate   = 0x0010
	swpFrameChanged = 0x0020
)

var (
	dwmapi               = windows.NewLazySystemDLL("dwmapi.dll")
	procDwmSetWindowAttr = dwmapi.NewProc("DwmSetWindowAttribute")
	user32               = windows.NewLazySystemDLL("user32.dll")
	procFindWindowW      = user32.NewProc("FindWindowW")
	procSetWindowPos     = user32.NewProc("SetWindowPos")
)

// applyWindowsMica enables the DWM backdrop without Wails' translucent
// window flag. The latter also adds WS_EX_NOREDIRECTIONBITMAP, which can
// leave native caption text on a separate opaque surface.
func applyWindowsMica() {
	className, err := windows.UTF16PtrFromString("ImageStudioWindow")
	if err != nil {
		return
	}
	hwnd, _, _ := procFindWindowW.Call(uintptr(unsafe.Pointer(className)), 0)
	if hwnd == 0 {
		return
	}

	backdrop := int32(dwmsbtMainWindow)
	procDwmSetWindowAttr.Call(
		hwnd,
		dwmwaSystemBackdropType,
		uintptr(unsafe.Pointer(&backdrop)),
		unsafe.Sizeof(backdrop),
	)

	// Request a non-client repaint after changing the backdrop attribute.
	flags := uintptr(swpNoSize | swpNoMove | swpNoZOrder | swpNoActivate | swpFrameChanged)
	procSetWindowPos.Call(hwnd, 0, 0, 0, 0, 0, flags)
}
