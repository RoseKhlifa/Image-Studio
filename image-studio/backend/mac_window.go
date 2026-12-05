package backend

import "github.com/wailsapp/wails/v2/pkg/runtime"

// Window chrome calls from the macOS workbench. On other platforms they do
// nothing (PrepareMacMenu reports false), so the frontend can call them
// unconditionally.

// PrepareMacMenu finishes the native menu bar once the window exists:
// Chinese titles for the system Edit menu, Hide Others / Show All, the
// windows and help menus. It reports whether a native menu bar is present,
// so the frontend can leave menu shortcuts (⌃⌘F) to it.
func (s *Service) PrepareMacMenu() bool {
	return macNativePrepareMenu()
}

// SetMacViewMenuState puts the checkmarks in 显示 › 参数面板 / 历史面板.
func (s *Service) SetMacViewMenuState(inspector bool, history bool) {
	macNativeSetViewChecked(macMenuInspectorTitle, inspector)
	macNativeSetViewChecked(macMenuHistoryTitle, history)
}

// SetMacAppearance follows the in-app theme ("light", "dark" or "system") so
// the traffic lights, menus and native dialogs match the page.
func (s *Service) SetMacAppearance(mode string) {
	switch mode {
	case "light", "dark":
	default:
		mode = "system"
	}
	macNativeSetAppearance(mode)
}

// MacTitleBarDoubleClick does what the system setting says a double click on
// a title bar should do (zoom, minimise or nothing). Without the native
// helper it falls back to zooming.
func (s *Service) MacTitleBarDoubleClick() {
	if macNativeTitleBarDoubleClick() {
		return
	}
	if ctx := s.ctx; ctx != nil {
		runtime.WindowToggleMaximise(ctx)
	}
}
