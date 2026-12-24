package backend

// startupWindowMargin keeps a little desktop visible around a window that
// would otherwise fill the whole work area, so it never looks maximised by
// accident and its edges stay grabbable.
const startupWindowMargin = 24

// WindowSize is a window size in device-independent pixels (96 DPI).
type WindowSize struct {
	Width, Height       int
	MinWidth, MinHeight int
}

// fitStartupWindow shrinks the requested window size so the whole window,
// title bar included, fits inside a work area of workWidth x workHeight
// device-independent pixels. A work area of zero or less means "unknown" and
// leaves the size untouched. The minimum size shrinks with it, otherwise the
// window manager would grow the window back past the work area.
func fitStartupWindow(size WindowSize, workWidth, workHeight int) WindowSize {
	if workWidth <= 0 || workHeight <= 0 {
		return size
	}
	maxWidth := max(workWidth-2*startupWindowMargin, workWidth*9/10)
	maxHeight := max(workHeight-2*startupWindowMargin, workHeight*9/10)
	size.Width = min(size.Width, maxWidth)
	size.Height = min(size.Height, maxHeight)
	size.MinWidth = min(size.MinWidth, size.Width)
	size.MinHeight = min(size.MinHeight, size.Height)
	return size
}
