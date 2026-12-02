//go:build windows

package backend

import (
	"fmt"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	whGetMessage           = 3
	pmRemove               = 1
	nativeDragQueueTimeout = 2 * time.Second
)

var (
	procFindDragWindow      = user32.NewProc("FindWindowExW")
	procDragWindowThread    = user32.NewProc("GetWindowThreadProcessId")
	procRegisterDragMessage = user32.NewProc("RegisterWindowMessageW")
	procSetDragThreadHook   = user32.NewProc("SetWindowsHookExW")
	procUnhookDragThread    = user32.NewProc("UnhookWindowsHookEx")
	procNextDragThreadHook  = user32.NewProc("CallNextHookEx")
	nativeDragUIHook        = windows.NewCallback(nativeDragUIMessage)
	nativeDragUICalls       sync.Map
	nativeDragUICallID      atomic.Uint64
)

// Wails dispatches Go bindings on worker goroutines. Keep OLE on the window's
// input queue by dispatching via a thread-local hook on our own UI thread instead
// of starting a second drag/capture loop on an unrelated worker thread.
func beginNativeFileDrag(path string) error {
	hwnd, threadID, err := nativeDragWindow()
	if err != nil {
		return err
	}
	return dispatchNativeDrag(hwnd, threadID, func() error {
		return beginNativeFileDragOnUIThread(path, hwnd)
	})
}

func nativeDragWindow() (uintptr, uint32, error) {
	class, _ := windows.UTF16PtrFromString("wailsWindow")
	var previous uintptr
	for {
		hwnd, _, _ := procFindDragWindow.Call(0, previous, uintptr(unsafe.Pointer(class)), 0)
		if hwnd == 0 {
			return 0, 0, fmt.Errorf("找不到当前应用的拖动窗口")
		}
		var pid uint32
		tid, _, _ := procDragWindowThread.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
		if tid != 0 && pid == windows.GetCurrentProcessId() {
			return hwnd, uint32(tid), nil
		}
		previous = hwnd
	}
}

func dispatchNativeDrag(hwnd uintptr, threadID uint32, run func() error) error {
	name, _ := windows.UTF16PtrFromString("ImageStudio.NativeFileDrag")
	message, _, err := procRegisterDragMessage.Call(uintptr(unsafe.Pointer(name)))
	if message == 0 {
		return fmt.Errorf("register native drag message: %v", err)
	}
	// The callback and target thread are in this process; no DLL injection or
	// cross-thread SetWindowSubclass is involved.
	hook, _, err := procSetDragThreadHook.Call(whGetMessage, nativeDragUIHook, 0, uintptr(threadID))
	if hook == 0 {
		return fmt.Errorf("install native drag UI hook: %v", err)
	}
	defer procUnhookDragThread.Call(hook)
	if threadID == windows.GetCurrentThreadId() {
		return run()
	}
	call := newNativeDragCall(run)
	id := uintptr(nativeDragUICallID.Add(1))
	nativeDragUICalls.Store(id, &nativeDragUIRequest{hwnd: hwnd, message: uint32(message), call: call})
	defer nativeDragUICalls.Delete(id)
	ok, _, err := procPostMessage.Call(hwnd, message, id, 0)
	if ok == 0 {
		call.cancelBeforeStart()
		return fmt.Errorf("queue native drag: %v", err)
	}
	timer := time.NewTimer(nativeDragQueueTimeout)
	defer timer.Stop()
	select {
	case err := <-call.done:
		return err
	case <-timer.C:
		if call.cancelBeforeStart() {
			return fmt.Errorf("窗口忙，未开始拖动，请松开鼠标后重试")
		}
		// An OLE call is already running. Its watchdog requests cancellation;
		// never release the service guard until that call has really returned.
		return <-call.done
	}
}

type nativeDragUIRequest struct {
	hwnd    uintptr
	message uint32
	call    *nativeDragCall
}

type dragUIMessage struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	x, y    int32
	private uint32
}

func nativeDragUIMessage(code int32, wParam, lParam uintptr) uintptr {
	var call *nativeDragCall
	if code >= 0 && wParam == pmRemove && lParam != 0 {
		msg := (*dragUIMessage)(unsafe.Pointer(lParam))
		if wake := nativeDragWakeMessage.Load(); wake != 0 && msg.message == wake {
			translateNativeDragWake(msg)
		} else if value, ok := nativeDragUICalls.Load(msg.wParam); ok {
			req := value.(*nativeDragUIRequest)
			if msg.hwnd == req.hwnd && msg.message == req.message {
				call = req.call
				msg.message = 0 // Consume our private message, keeping the normal pump alive.
			}
		}
	}
	result, _, _ := procNextDragThreadHook.Call(0, uintptr(code), wParam, lParam)
	if call != nil {
		call.execute()
	}
	return result
}
