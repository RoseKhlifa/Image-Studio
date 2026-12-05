//go:build darwin

package backend

/*
#cgo CFLAGS: -x objective-c -fobjc-arc -mmacosx-version-min=10.13
#cgo LDFLAGS: -framework Cocoa -framework Foundation -mmacosx-version-min=10.13

#import <Cocoa/Cocoa.h>
#import <Foundation/Foundation.h>
#import <stdlib.h>

// Runs a block on the main thread and waits for it. Bound methods are called
// from goroutines, never from the main thread, but stay safe if that changes.
static void image_studio_run_on_main_sync(dispatch_block_t block) {
	if ([NSThread isMainThread]) {
		block();
	} else {
		dispatch_sync(dispatch_get_main_queue(), block);
	}
}

// Wails' role menus (Edit, Speech) only have English titles.
static NSDictionary<NSString *, NSString *> *image_studio_menu_titles(void) {
	return @{
		@"Edit": @"编辑",
		@"Undo": @"撤销",
		@"Redo": @"重做",
		@"Cut": @"剪切",
		@"Copy": @"拷贝",
		@"Paste": @"粘贴",
		@"Paste and Match Style": @"粘贴并匹配样式",
		@"Delete": @"删除",
		@"Select All": @"全选",
		@"Speech": @"语音",
		@"Start Speaking": @"开始朗读",
		@"Stop Speaking": @"停止朗读",
	};
}

static void image_studio_localize_menu(NSMenu *menu, NSDictionary<NSString *, NSString *> *titles) {
	if (menu == nil) {
		return;
	}
	NSString *menuTitle = titles[menu.title];
	if (menuTitle != nil) {
		menu.title = menuTitle;
	}
	for (NSMenuItem *item in menu.itemArray) {
		NSString *title = titles[item.title];
		if (title != nil) {
			item.title = title;
		}
		if (item.hasSubmenu) {
			image_studio_localize_menu(item.submenu, titles);
		}
	}
}

static NSMenu *image_studio_top_menu(NSString *title) {
	NSMenu *main = [NSApp mainMenu];
	for (NSMenuItem *item in main.itemArray) {
		if (item.hasSubmenu && ([item.title isEqualToString:title] || [item.submenu.title isEqualToString:title])) {
			return item.submenu;
		}
	}
	return nil;
}

static BOOL image_studio_menu_has_action(NSMenu *menu, SEL action) {
	for (NSMenuItem *item in menu.itemArray) {
		if (item.action == action) {
			return YES;
		}
	}
	return NO;
}

// 隐藏其他 / 全部显示 need NSApplication actions, which Go menu items cannot
// call. They go right after 隐藏 Image Studio (⌘H) in the app menu.
static void image_studio_add_hide_items(void) {
	NSMenuItem *first = [NSApp mainMenu].itemArray.firstObject;
	NSMenu *appMenu = first.submenu;
	if (appMenu == nil || image_studio_menu_has_action(appMenu, @selector(hideOtherApplications:))) {
		return;
	}
	NSInteger index = -1;
	for (NSInteger i = 0; i < appMenu.numberOfItems; i++) {
		NSMenuItem *item = [appMenu itemAtIndex:i];
		if ([item.keyEquivalent isEqualToString:@"h"] && (item.keyEquivalentModifierMask & NSEventModifierFlagOption) == 0) {
			index = i;
			break;
		}
	}
	if (index < 0) {
		return;
	}
	NSMenuItem *others = [[NSMenuItem alloc] initWithTitle:@"隐藏其他" action:@selector(hideOtherApplications:) keyEquivalent:@"h"];
	others.keyEquivalentModifierMask = NSEventModifierFlagOption | NSEventModifierFlagCommand;
	others.target = NSApp;
	[appMenu insertItem:others atIndex:index + 1];
	NSMenuItem *showAll = [[NSMenuItem alloc] initWithTitle:@"全部显示" action:@selector(unhideAllApplications:) keyEquivalent:@""];
	showAll.target = NSApp;
	[appMenu insertItem:showAll atIndex:index + 2];
}

// The window menu gets 前置全部窗口 and becomes NSApp.windowsMenu, so the
// system lists the open window there.
static void image_studio_finish_window_menu(NSString *title) {
	NSMenu *windowMenu = image_studio_top_menu(title);
	if (windowMenu == nil) {
		return;
	}
	if (!image_studio_menu_has_action(windowMenu, @selector(arrangeInFront:))) {
		[windowMenu addItem:[NSMenuItem separatorItem]];
		NSMenuItem *front = [[NSMenuItem alloc] initWithTitle:@"前置全部窗口" action:@selector(arrangeInFront:) keyEquivalent:@""];
		front.target = NSApp;
		[windowMenu addItem:front];
	}
	[NSApp setWindowsMenu:windowMenu];
}

static int image_studio_prepare_mac_menu(const char *windowTitle, const char *helpTitle) {
	NSString *window = [NSString stringWithUTF8String:windowTitle];
	NSString *help = [NSString stringWithUTF8String:helpTitle];
	__block int ready = 0;
	image_studio_run_on_main_sync(^{
		if ([NSApp mainMenu] == nil) {
			return;
		}
		image_studio_localize_menu([NSApp mainMenu], image_studio_menu_titles());
		image_studio_add_hide_items();
		image_studio_finish_window_menu(window);
		NSMenu *helpMenu = image_studio_top_menu(help);
		if (helpMenu != nil) {
			[NSApp setHelpMenu:helpMenu];
		}
		ready = 1;
	});
	return ready;
}

static void image_studio_set_view_checked(const char *viewTitle, const char *itemTitle, int checked) {
	NSString *view = [NSString stringWithUTF8String:viewTitle];
	NSString *title = [NSString stringWithUTF8String:itemTitle];
	dispatch_async(dispatch_get_main_queue(), ^{
		NSMenu *menu = image_studio_top_menu(view);
		NSMenuItem *item = [menu itemWithTitle:title];
		if (item != nil) {
			item.state = checked ? NSControlStateValueOn : NSControlStateValueOff;
		}
	});
}

// "light" / "dark" pin the appearance; anything else follows the system.
static void image_studio_set_appearance(const char *mode) {
	NSString *value = [NSString stringWithUTF8String:mode];
	dispatch_async(dispatch_get_main_queue(), ^{
		if (@available(macOS 10.14, *)) {
			NSAppearance *appearance = nil;
			if ([value isEqualToString:@"dark"]) {
				appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
			} else if ([value isEqualToString:@"light"]) {
				appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
			}
			NSApp.appearance = appearance;
		}
	});
}

// System Settings › Desktop & Dock › "Double-click a window's title bar to".
static int image_studio_title_bar_double_click(void) {
	dispatch_async(dispatch_get_main_queue(), ^{
		NSWindow *window = [NSApp keyWindow];
		if (window == nil) {
			window = [NSApp mainWindow];
		}
		if (window == nil) {
			return;
		}
		NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
		NSString *action = [[defaults persistentDomainForName:NSGlobalDomain] objectForKey:@"AppleActionOnDoubleClick"];
		if (![action isKindOfClass:[NSString class]]) {
			action = [defaults boolForKey:@"AppleMiniaturizeOnDoubleClick"] ? @"Minimize" : @"Maximize";
		}
		if ([action isEqualToString:@"Minimize"]) {
			[window performMiniaturize:nil];
		} else if (![action isEqualToString:@"None"]) {
			[window zoom:nil];
		}
	});
	return 1;
}

// The app's own 全屏预览 (⌃⌘F) is the only full-screen item; without this
// AppKit adds its own "Enter Full Screen" with the same shortcut.
static void image_studio_disable_system_fullscreen_item(void) {
	[[NSUserDefaults standardUserDefaults] registerDefaults:@{@"NSFullScreenMenuItemEverywhere": @NO}];
}
*/
import "C"

import "unsafe"

func init() {
	C.image_studio_disable_system_fullscreen_item()
}

func macNativePrepareMenu() bool {
	window := C.CString(macMenuWindowTitle)
	defer C.free(unsafe.Pointer(window))
	help := C.CString(macMenuHelpTitle)
	defer C.free(unsafe.Pointer(help))
	return C.image_studio_prepare_mac_menu(window, help) == 1
}

func macNativeSetViewChecked(title string, checked bool) {
	view := C.CString(macMenuViewTitle)
	defer C.free(unsafe.Pointer(view))
	item := C.CString(title)
	defer C.free(unsafe.Pointer(item))
	value := C.int(0)
	if checked {
		value = 1
	}
	C.image_studio_set_view_checked(view, item, value)
}

func macNativeSetAppearance(mode string) {
	value := C.CString(mode)
	defer C.free(unsafe.Pointer(value))
	C.image_studio_set_appearance(value)
}

func macNativeTitleBarDoubleClick() bool {
	return C.image_studio_title_bar_double_click() == 1
}
