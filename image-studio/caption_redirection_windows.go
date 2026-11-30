//go:build windows

package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	windowStyleEx               = -20
	windowExNoRedirectionBitmap = 0x00200000
	swpNoSize                   = 0x0001
	swpNoMove                   = 0x0002
	swpNoZOrder                 = 0x0004
	swpNoActivate               = 0x0010
	swpFrameChanged             = 0x0020
)

var (
	user32                = windows.NewLazySystemDLL("user32.dll")
	procGetWindowLongPtrW = user32.NewProc("GetWindowLongPtrW")
	procSetWindowLongPtrW = user32.NewProc("SetWindowLongPtrW")
	procFindWindowW       = user32.NewProc("FindWindowW")
	procSetWindowPos      = user32.NewProc("SetWindowPos")
)

// restoreWindowsCaptionRedirection removes only the extended style Wails
// adds for WindowIsTranslucent. The DWM Mica backdrop is already active, and
// remains untouched; the ordinary redirection surface is restored for the
// native caption text.
func restoreWindowsCaptionRedirection() {
	className, err := windows.UTF16PtrFromString("ImageStudioWindow")
	if err != nil {
		return
	}
	hwnd, _, _ := procFindWindowW.Call(uintptr(unsafe.Pointer(className)), 0)
	if hwnd == 0 {
		return
	}

	styleIndex := int32(windowStyleEx)
	style, _, _ := procGetWindowLongPtrW.Call(hwnd, uintptr(styleIndex))
	if style&windowExNoRedirectionBitmap == 0 {
		return
	}
	procSetWindowLongPtrW.Call(hwnd, uintptr(styleIndex), style&^windowExNoRedirectionBitmap)

	flags := uintptr(swpNoSize | swpNoMove | swpNoZOrder | swpNoActivate | swpFrameChanged)
	procSetWindowPos.Call(hwnd, 0, 0, 0, 0, 0, flags)
}
