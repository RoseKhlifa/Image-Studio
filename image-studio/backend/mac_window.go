package backend

import "github.com/wailsapp/wails/v2/pkg/runtime"

// Window chrome calls from the macOS workbench. On other platforms they do
// nothing (PrepareMacMenu reports false), so the frontend can call them
// unconditionally.

// PrepareMacMenu finishes the native menu bar once the window exists:
// Chinese titles for the system Edit menu, Services, Hide Others / Show All,
// the windows and help menus. It also keeps the window on the unified toolbar
// style the page's title bar is laid out for. It reports whether a native
// menu bar is present.
func (s *Service) PrepareMacMenu() bool {
	return macNativePrepareMenu()
}

// SetMacViewMenuState puts the checkmarks in 显示 › 参数面板 / 历史面板 / 专注画布.
func (s *Service) SetMacViewMenuState(inspector bool, history bool, focus bool) {
	macNativeSetViewChecked(macMenuInspectorTitle, inspector)
	macNativeSetViewChecked(macMenuHistoryTitle, history)
	macNativeSetViewChecked(macMenuFocusTitle, focus)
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

// MacTitleBarMetrics says where the traffic lights are, in CSS pixels from
// the top-left corner of the window, so the page's title bar can line up with
// them on every macOS version.
type MacTitleBarMetrics struct {
	// Native is false off macOS or while there is no window.
	Native bool `json:"native"`
	// LightsRight is the right edge of the zoom (green) button.
	LightsRight float64 `json:"lightsRight"`
	// LightsCenterY is the vertical centre of the three buttons.
	LightsCenterY float64 `json:"lightsCenterY"`
	// Fullscreen is true in native full screen, where the buttons are hidden.
	Fullscreen bool `json:"fullscreen"`
}

func (s *Service) MacTitleBarMetrics() MacTitleBarMetrics {
	return macNativeTitleBarMetrics()
}
