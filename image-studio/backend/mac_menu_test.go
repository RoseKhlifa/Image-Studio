package backend

import (
	"sort"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v2/pkg/menu"
)

type fakeMacMenuHost struct {
	emitted []string
	calls   map[string]int
}

func newFakeMacMenuHost() *fakeMacMenuHost {
	return &fakeMacMenuHost{calls: map[string]int{}}
}

func (f *fakeMacMenuHost) host() macMenuHost {
	return macMenuHost{
		emit:     func(action string) { f.emitted = append(f.emitted, action) },
		hide:     func() { f.calls["hide"]++ },
		minimise: func() { f.calls["minimise"]++ },
		zoom:     func() { f.calls["zoom"]++ },
		quit:     func() { f.calls["quit"]++ },
	}
}

func macMenuSubmenu(t *testing.T, root *menu.Menu, label string) *menu.Menu {
	t.Helper()
	for _, item := range root.Items {
		if item.Type == menu.SubmenuType && item.Label == label {
			return item.SubMenu
		}
	}
	t.Fatalf("menu bar has no %q menu", label)
	return nil
}

func macMenuTextItems(m *menu.Menu) []*menu.MenuItem {
	var items []*menu.MenuItem
	for _, item := range m.Items {
		switch item.Type {
		case menu.TextType:
			items = append(items, item)
		case menu.SubmenuType:
			items = append(items, macMenuTextItems(item.SubMenu)...)
		}
	}
	return items
}

func macMenuAcceleratorKey(item *menu.MenuItem) string {
	if item.Accelerator == nil {
		return ""
	}
	mods := make([]string, 0, len(item.Accelerator.Modifiers))
	for _, mod := range item.Accelerator.Modifiers {
		mods = append(mods, string(mod))
	}
	sort.Strings(mods)
	return strings.Join(mods, "+") + "+" + strings.ToLower(item.Accelerator.Key)
}

func TestMacAppMenuBarOrder(t *testing.T) {
	root := buildMacAppMenu(newFakeMacMenuHost().host())

	var got []string
	for _, item := range root.Items {
		switch {
		case item.Role == menu.EditMenuRole:
			got = append(got, "<edit>")
		case item.Type == menu.SubmenuType:
			got = append(got, item.Label)
		default:
			t.Fatalf("unexpected top-level item %+v", item)
		}
	}
	want := []string{"Image Studio", "文件", "<edit>", macMenuViewTitle, macMenuWindowTitle, macMenuHelpTitle}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("menu bar = %v, want %v", got, want)
	}
}

func TestMacAppMenuItemsAreWired(t *testing.T) {
	fake := newFakeMacMenuHost()
	root := buildMacAppMenu(fake.host())

	seen := map[string]string{}
	for _, item := range macMenuTextItems(root) {
		if item.Click == nil {
			t.Errorf("%q has no click handler", item.Label)
			continue
		}
		if key := macMenuAcceleratorKey(item); key != "" {
			if other, dup := seen[key]; dup {
				t.Errorf("%q and %q share the shortcut %s", other, item.Label, key)
			}
			seen[key] = item.Label
		}
		item.Click(&menu.CallbackData{MenuItem: item})
	}

	known := map[string]bool{
		macMenuActionAbout: true, macMenuActionSettings: true, macMenuActionCheckUpdate: true,
		macMenuActionNewTab: true, macMenuActionCloseTab: true, macMenuActionOpenImage: true,
		macMenuActionToggleInspect: true, macMenuActionToggleHistory: true, macMenuActionFocusMode: true,
		macMenuActionFullscreen: true, macMenuActionTimeline: true, macMenuActionUpstreamStats: true, macMenuActionHelp: true,
		macMenuActionProjectHome: true, macMenuActionReportProblem: true,
	}
	emitted := map[string]int{}
	for _, action := range fake.emitted {
		if !known[action] {
			t.Errorf("menu emitted unknown action %q", action)
		}
		emitted[action]++
	}
	for action := range known {
		if emitted[action] != 1 {
			t.Errorf("action %q emitted %d times, want once", action, emitted[action])
		}
	}
	for _, name := range []string{"hide", "minimise", "zoom", "quit"} {
		if fake.calls[name] != 1 {
			t.Errorf("%s called %d times, want once", name, fake.calls[name])
		}
	}
}

func TestMacAppMenuStandardShortcuts(t *testing.T) {
	root := buildMacAppMenu(newFakeMacMenuHost().host())

	byKey := map[string]string{}
	for _, item := range macMenuTextItems(root) {
		if key := macMenuAcceleratorKey(item); key != "" {
			byKey[key] = item.Label
		}
	}
	for key, label := range map[string]string{
		"cmdorctrl+,":      "设置…",
		"cmdorctrl+h":      "隐藏 Image Studio",
		"cmdorctrl+q":      "退出 Image Studio",
		"cmdorctrl+n":      "新建标签页",
		"cmdorctrl+o":      "打开图片…",
		"cmdorctrl+w":      "关闭标签页",
		"cmdorctrl+m":      "最小化",
		"cmdorctrl+ctrl+f": "全屏预览",
		"cmdorctrl+ctrl+s": macMenuInspectorTitle,
	} {
		if byKey[key] != label {
			t.Errorf("shortcut %s = %q, want %q", key, byKey[key], label)
		}
	}
}

// The native side finds these by title to set checkmarks and to register the
// windows and help menus.
func TestMacAppMenuNativeLookups(t *testing.T) {
	root := buildMacAppMenu(newFakeMacMenuHost().host())

	view := macMenuSubmenu(t, root, macMenuViewTitle)
	for _, title := range []string{macMenuInspectorTitle, macMenuHistoryTitle, macMenuFocusTitle} {
		found := false
		for _, item := range view.Items {
			if item.Label == title {
				found = true
			}
		}
		if !found {
			t.Errorf("%s menu has no %q item", macMenuViewTitle, title)
		}
	}
	macMenuSubmenu(t, root, macMenuWindowTitle)
	macMenuSubmenu(t, root, macMenuHelpTitle)
}

func TestMacAppMenuWithoutContextDoesNothing(t *testing.T) {
	svc := &Service{}
	root := MacAppMenu(svc)
	for _, item := range macMenuTextItems(root) {
		item.Click(&menu.CallbackData{MenuItem: item})
	}
}
