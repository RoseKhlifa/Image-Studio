//go:build windows

package backend

import (
	"fmt"
	"runtime"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// This hidden test window owns a real Windows message pump. No OLE drag,
// Explorer process, user files, credentials or foreground input is involved.
func nativeDragTestWindow(t *testing.T, pump <-chan struct{}) (uintptr, uint32) {
	t.Helper()
	type result struct {
		hwnd uintptr
		tid  uint32
		err  error
	}
	ready := make(chan result, 1)
	done := make(chan struct{})
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		defer close(done)
		class, _ := windows.UTF16PtrFromString("STATIC")
		hwnd, _, err := user32.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(class)), 0, 0x00cf0000, 0, 0, 100, 100, 0, 0, 0, 0)
		if hwnd == 0 {
			ready <- result{err: fmt.Errorf("create test window: %v", err)}
			return
		}
		defer user32.NewProc("DestroyWindow").Call(hwnd)
		ready <- result{hwnd: hwnd, tid: windows.GetCurrentThreadId()}
		<-pump
		for {
			var msg dragUIMessage
			ok, _, _ := user32.NewProc("GetMessageW").Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
			if int32(ok) <= 0 {
				return
			}
			user32.NewProc("TranslateMessage").Call(uintptr(unsafe.Pointer(&msg)))
			user32.NewProc("DispatchMessageW").Call(uintptr(unsafe.Pointer(&msg)))
		}
	}()
	r := <-ready
	if r.err != nil {
		t.Fatal(r.err)
	}
	t.Cleanup(func() {
		// This is our idle test pump, not the modal OLE loop.
		user32.NewProc("PostThreadMessageW").Call(uintptr(r.tid), 0x0012, 0, 0)
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Error("test UI pump did not stop")
		}
	})
	return r.hwnd, r.tid
}

func TestNativeDragDispatchRunsOnWindowThreadAndCanRepeat(t *testing.T) {
	pump := make(chan struct{})
	close(pump)
	hwnd, tid := nativeDragTestWindow(t, pump)
	for i := 0; i < 20; i++ {
		called := false
		err := dispatchNativeDrag(hwnd, tid, func() error {
			called = true
			if windows.GetCurrentThreadId() != tid {
				return fmt.Errorf("runner is not on window thread")
			}
			return nil
		})
		if err != nil || !called {
			t.Fatalf("dispatch %d: called=%v err=%v", i, called, err)
		}
	}
	nativeDragUICalls.Range(func(_, _ any) bool {
		t.Error("completed UI request leaked")
		return false
	})
}

func TestNativeDragDispatchTimeoutDoesNotRunDelayedMessage(t *testing.T) {
	pump := make(chan struct{})
	hwnd, tid := nativeDragTestWindow(t, pump)
	called := false
	err := dispatchNativeDrag(hwnd, tid, func() error { called = true; return nil })
	close(pump)
	if err == nil {
		t.Error("expected timeout with UI pump blocked")
	}
	// The first request is still in the queue. The next request must execute
	// without accidentally admitting that cancelled drag as well.
	if err := dispatchNativeDrag(hwnd, tid, func() error { return nil }); err != nil {
		t.Fatal(err)
	}
	if called {
		t.Fatal("timed out request ran after the UI pump resumed")
	}
}

func TestNativeDragWatchdogDoesNotWakeAfterTerminalAcknowledgement(t *testing.T) {
	const timer = 1
	source := &dropSource{state: nativeDragState{action: nativeDragDrop, acknowledged: true}}
	nativeDragTimers.Store(uintptr(timer), source)
	defer nativeDragTimers.Delete(uintptr(timer))
	if got := nativeDragTimerTick(0, 0, timer, 0); got != 0 {
		t.Fatalf("unexpected timer result: %v", got)
	}
}

func TestNativeDragLateWakeDoesNotBecomeEscapeAfterCleanup(t *testing.T) {
	const id = 123
	source := &dropSource{ownerWindow: 99, state: nativeDragState{action: nativeDragCancel}}
	nativeDragWakeSources.Store(uintptr(id), source)
	defer nativeDragWakeSources.Delete(uintptr(id))
	msg := dragUIMessage{hwnd: 99, message: 50000, wParam: id}
	translateNativeDragWake(&msg)
	if msg.message != uint32(wmKeyDown) || msg.wParam != virtualKeyEscape {
		t.Fatal("pending cancellation did not wake the modal OLE loop")
	}
	source.state.acknowledged = true
	msg = dragUIMessage{hwnd: 99, message: 50000, wParam: id}
	translateNativeDragWake(&msg)
	if msg.message != 0 {
		t.Fatal("late wake could inject Escape into the drop target's dialog")
	}
	nativeDragWakeSources.Delete(uintptr(id))
	msg = dragUIMessage{hwnd: 99, message: 50000, wParam: id}
	translateNativeDragWake(&msg)
	if msg.message != 0 {
		t.Fatal("late wake could inject Escape after native cleanup")
	}
}
