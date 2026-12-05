package backend

import (
	"context"

	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/menu/keys"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// macOS 菜单栏。Wails 不设菜单时 macOS 上是一条空菜单栏：没有「编辑」菜单，
// 输入框里 ⌘C / ⌘V / ⌘A / ⌘Z 都不起作用，也没有 ⌘Q、⌘H、⌘M。
//
// 应用自己的命令（设置、新建标签、切换面板……）点下去只发一个事件给前端，
// 由前端按当前状态去做；编辑菜单用 Wails 的系统角色，剪切、复制、粘贴走
// 系统自带的响应链。Wails 的角色菜单只有英文标题，前端挂载后调用
// PrepareMacMenu 把它们改成中文（见 mac_native_darwin.go）。

// MacMenuEvent is emitted with one of the macMenuAction* values.
const MacMenuEvent = "mac-menu"

const (
	macMenuActionAbout         = "about"
	macMenuActionSettings      = "settings"
	macMenuActionCheckUpdate   = "check-update"
	macMenuActionNewTab        = "new-tab"
	macMenuActionCloseTab      = "close-tab"
	macMenuActionOpenImage     = "open-image"
	macMenuActionToggleInspect = "toggle-inspector"
	macMenuActionToggleHistory = "toggle-history"
	macMenuActionFocusMode     = "toggle-focus"
	macMenuActionFullscreen    = "toggle-fullscreen"
	macMenuActionTimeline      = "history-timeline"
	macMenuActionUpstreamStats = "upstream-stats"
	macMenuActionHelp          = "help"
	macMenuActionProjectHome   = "project-home"
	macMenuActionReportProblem = "report-problem"
)

// Menu and item titles the native side looks up by name (checkmarks, the
// windows and help menus). Keep them in one place.
const (
	macMenuViewTitle      = "显示"
	macMenuWindowTitle    = "窗口"
	macMenuHelpTitle      = "帮助"
	macMenuInspectorTitle = "参数面板"
	macMenuHistoryTitle   = "历史面板"
	macMenuFocusTitle     = "专注画布"
)

// macMenuHost is what the menu needs from the running app. Tests pass fakes.
type macMenuHost struct {
	emit     func(action string)
	hide     func()
	minimise func()
	zoom     func()
	quit     func()
}

func buildMacAppMenu(host macMenuHost) *menu.Menu {
	emit := func(action string) menu.Callback {
		return func(*menu.CallbackData) { host.emit(action) }
	}
	call := func(fn func()) menu.Callback {
		return func(*menu.CallbackData) { fn() }
	}

	root := menu.NewMenu()

	// 第一个子菜单就是应用菜单，菜单栏上显示的是应用名，不是这里的标题。
	app := root.AddSubmenu("Image Studio")
	app.AddText("关于 Image Studio", nil, emit(macMenuActionAbout))
	app.AddText("检查更新…", nil, emit(macMenuActionCheckUpdate))
	app.AddSeparator()
	app.AddText("设置…", keys.CmdOrCtrl(","), emit(macMenuActionSettings))
	app.AddSeparator()
	// 「隐藏其他」「全部显示」要用系统动作，由原生代码插在这一项后面。
	app.AddText("隐藏 Image Studio", keys.CmdOrCtrl("h"), call(host.hide))
	app.AddSeparator()
	app.AddText("退出 Image Studio", keys.CmdOrCtrl("q"), call(host.quit))

	file := root.AddSubmenu("文件")
	file.AddText("新建标签页", keys.CmdOrCtrl("n"), emit(macMenuActionNewTab))
	file.AddText("打开图片…", keys.CmdOrCtrl("o"), emit(macMenuActionOpenImage))
	file.AddSeparator()
	file.AddText("关闭标签页", keys.CmdOrCtrl("w"), emit(macMenuActionCloseTab))

	root.Append(menu.EditMenu())

	view := root.AddSubmenu(macMenuViewTitle)
	// ⌃⌘S is the standard Mac shortcut for showing or hiding the sidebar.
	view.AddText(macMenuInspectorTitle, keys.Combo("s", keys.ControlKey, keys.CmdOrCtrlKey), emit(macMenuActionToggleInspect))
	view.AddText(macMenuHistoryTitle, nil, emit(macMenuActionToggleHistory))
	view.AddText(macMenuFocusTitle, nil, emit(macMenuActionFocusMode))
	view.AddSeparator()
	view.AddText("历史时间线…", nil, emit(macMenuActionTimeline))
	view.AddText("上游统计…", nil, emit(macMenuActionUpstreamStats))
	view.AddSeparator()
	view.AddText("全屏预览", keys.Combo("f", keys.ControlKey, keys.CmdOrCtrlKey), emit(macMenuActionFullscreen))

	window := root.AddSubmenu(macMenuWindowTitle)
	window.AddText("最小化", keys.CmdOrCtrl("m"), call(host.minimise))
	window.AddText("缩放", nil, call(host.zoom))

	help := root.AddSubmenu(macMenuHelpTitle)
	help.AddText("接口说明", nil, emit(macMenuActionHelp))
	help.AddSeparator()
	help.AddText("项目主页", nil, emit(macMenuActionProjectHome))
	help.AddText("反馈问题", nil, emit(macMenuActionReportProblem))

	return root
}

// MacAppMenu builds the macOS menu bar for the app. The context is read when
// an item is clicked: the menu is built before Startup sets it.
func MacAppMenu(s *Service) *menu.Menu {
	withCtx := func(fn func(ctx context.Context)) func() {
		return func() {
			if ctx := s.ctx; ctx != nil {
				fn(ctx)
			}
		}
	}
	return buildMacAppMenu(macMenuHost{
		emit: func(action string) {
			if ctx := s.ctx; ctx != nil {
				runtime.EventsEmit(ctx, MacMenuEvent, action)
			}
		},
		hide:     withCtx(runtime.Hide),
		minimise: withCtx(runtime.WindowMinimise),
		zoom:     withCtx(runtime.WindowToggleMaximise),
		quit:     withCtx(runtime.Quit),
	})
}
