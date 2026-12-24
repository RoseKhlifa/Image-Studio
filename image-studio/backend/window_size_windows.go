//go:build windows

package backend

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	windowSizeUser32      = windows.NewLazySystemDLL("user32.dll")
	windowSizeShcore      = windows.NewLazySystemDLL("shcore.dll")
	procMonitorFromWindow = windowSizeUser32.NewProc("MonitorFromWindow")
	procGetMonitorInfoW   = windowSizeUser32.NewProc("GetMonitorInfoW")
	procGetDpiForMonitor  = windowSizeShcore.NewProc("GetDpiForMonitor")
	procGetDeviceCaps     = windows.NewLazySystemDLL("gdi32.dll").NewProc("GetDeviceCaps")
	procGetDC             = windowSizeUser32.NewProc("GetDC")
	procReleaseDC         = windowSizeUser32.NewProc("ReleaseDC")
)

const (
	monitorDefaultToPrimary = 1
	mdtEffectiveDPI         = 0
	logPixelsY              = 90
)

type monitorInfo struct {
	cbSize    uint32
	rcMonitor windows.Rect
	rcWork    windows.Rect
	dwFlags   uint32
}

// FitWindowsStartupWindow shrinks the startup window so it fits the primary
// monitor's work area (the screen minus the taskbar). Wails opens the window
// at the requested size and centres it in the work area; a window taller than
// the work area ends up with its title bar above the top of the screen, and
// dragging it down pushes its bottom edge under the taskbar.
func FitWindowsStartupWindow(size WindowSize) WindowSize {
	workWidth, workHeight, ok := primaryWorkAreaDIP()
	if !ok {
		return size
	}
	return fitStartupWindow(size, workWidth, workHeight)
}

// primaryWorkAreaDIP returns the primary monitor's work area in
// device-independent pixels, the unit Wails uses for window sizes.
func primaryWorkAreaDIP() (width, height int, ok bool) {
	// With no window yet, MONITOR_DEFAULTTOPRIMARY picks the primary monitor,
	// where Wails creates and centres the main window.
	monitor, _, _ := procMonitorFromWindow.Call(0, monitorDefaultToPrimary)
	if monitor == 0 {
		return 0, 0, false
	}
	info := monitorInfo{cbSize: uint32(unsafe.Sizeof(monitorInfo{}))}
	if r, _, _ := procGetMonitorInfoW.Call(monitor, uintptr(unsafe.Pointer(&info))); r == 0 {
		return 0, 0, false
	}
	dpi := monitorDPI(monitor)
	if dpi == 0 {
		return 0, 0, false
	}
	physicalWidth := int(info.rcWork.Right - info.rcWork.Left)
	physicalHeight := int(info.rcWork.Bottom - info.rcWork.Top)
	return physicalWidth * 96 / dpi, physicalHeight * 96 / dpi, physicalWidth > 0 && physicalHeight > 0
}

func monitorDPI(monitor uintptr) int {
	if procGetDpiForMonitor.Find() == nil {
		var dpiX, dpiY uint32
		hr, _, _ := procGetDpiForMonitor.Call(monitor, mdtEffectiveDPI, uintptr(unsafe.Pointer(&dpiX)), uintptr(unsafe.Pointer(&dpiY)))
		if hr == 0 && dpiY > 0 {
			return int(dpiY)
		}
	}
	// Windows 7 and 8.0 have no GetDpiForMonitor; use the system DPI.
	dc, _, _ := procGetDC.Call(0)
	if dc == 0 {
		return 96
	}
	defer procReleaseDC.Call(0, dc)
	if dpi, _, _ := procGetDeviceCaps.Call(dc, logPixelsY); dpi > 0 {
		return int(dpi)
	}
	return 96
}
