//go:build !darwin

package backend

func macNativePrepareMenu() bool { return false }

func macNativeSetViewChecked(string, bool) {}

func macNativeSetAppearance(string) {}

func macNativeTitleBarDoubleClick() bool { return false }
