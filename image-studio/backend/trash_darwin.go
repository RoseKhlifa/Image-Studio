//go:build darwin

package backend

/*
#cgo CFLAGS: -x objective-c -fobjc-arc -mmacosx-version-min=10.13
#cgo LDFLAGS: -framework Foundation -mmacosx-version-min=10.13

#import <Foundation/Foundation.h>
#import <stdlib.h>
#import <string.h>

static char *image_studio_make_trash_error(const char *message) {
	if (message == NULL) {
		return NULL;
	}
	size_t len = strlen(message);
	char *buf = (char *)malloc(len + 1);
	if (buf == NULL) {
		return NULL;
	}
	memcpy(buf, message, len + 1);
	return buf;
}

// 走 NSFileManager 的 trashItemAtURL:，和在访达里按删除键一样：文件进废纸篓，
// 可以「放回原处」，不是永久删除。
static int image_studio_trash_item(const char *path, char **errOut) {
	@autoreleasepool {
		if (path == NULL || path[0] == '\0') {
			*errOut = image_studio_make_trash_error("路径不能为空");
			return 1;
		}
		NSString *filePath = [NSString stringWithUTF8String:path];
		if (filePath == nil) {
			*errOut = image_studio_make_trash_error("路径无效");
			return 1;
		}
		NSURL *url = [NSURL fileURLWithPath:filePath];
		if (url == nil) {
			*errOut = image_studio_make_trash_error("路径无效");
			return 1;
		}
		NSError *error = nil;
		NSURL *resulting = nil;
		if (![[NSFileManager defaultManager] trashItemAtURL:url resultingItemURL:&resulting error:&error]) {
			const char *message = "移到废纸篓失败";
			if (error != nil) {
				NSString *described = [error localizedDescription];
				if (described != nil && [described length] > 0) {
					message = [described UTF8String];
				}
			}
			*errOut = image_studio_make_trash_error(message);
			return 1;
		}
		return 0;
	}
}

static void image_studio_free_trash_error(char *value) {
	if (value != NULL) {
		free(value);
	}
}
*/
import "C"

import (
	"errors"
	"unsafe"
)

// moveToTrash 把文件移进 macOS 的废纸篓。
func moveToTrash(path string) error {
	cPath := C.CString(path)
	defer C.free(unsafe.Pointer(cPath))

	var errPtr *C.char
	code := C.image_studio_trash_item(cPath, &errPtr)
	defer func() {
		if errPtr != nil {
			C.image_studio_free_trash_error(errPtr)
		}
	}()
	if code != 0 {
		if errPtr != nil {
			return errors.New(C.GoString(errPtr))
		}
		return errors.New("移到废纸篓失败")
	}
	return nil
}
