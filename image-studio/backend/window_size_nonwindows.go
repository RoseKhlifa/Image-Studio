//go:build !windows

package backend

// FitWindowsStartupWindow only adjusts the size on Windows.
func FitWindowsStartupWindow(size WindowSize) WindowSize {
	return size
}
