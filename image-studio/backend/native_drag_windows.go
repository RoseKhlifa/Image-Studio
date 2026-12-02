//go:build windows

package backend

import (
	"fmt"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	sOK                         uintptr = 0x00000000
	sFalse                      uintptr = 0x00000001
	eNoInterface                uintptr = 0x80004002
	dragDropSDrop               uintptr = 0x00040100
	dragDropSCancel             uintptr = 0x00040101
	dragDropSUseDefaultCursors  uintptr = 0x00040102
	dropEffectCopy              uintptr = 0x00000001
	mouseKeyStateLeftButtonDown uintptr = 0x00000001
	globalAllocMoveableZeroInit uintptr = 0x00000042
	virtualKeyLeftButton        uintptr = 0x01
	virtualKeyEscape            uintptr = 0x1b
	wmKeyDown                   uintptr = 0x0100
	wmLeftButtonUp              uintptr = 0x0202
	cfHDrop                     uint16  = 15
	dvAspectContent             uint32  = 1
	tymedHGlobal                uint32  = 1
)

var (
	ole32                  = windows.NewLazySystemDLL("ole32.dll")
	shell32                = windows.NewLazySystemDLL("shell32.dll")
	kernel32               = windows.NewLazySystemDLL("kernel32.dll")
	user32                 = windows.NewLazySystemDLL("user32.dll")
	procOleInitialize      = ole32.NewProc("OleInitialize")
	procOleUninitialize    = ole32.NewProc("OleUninitialize")
	procDoDragDrop         = ole32.NewProc("DoDragDrop")
	procSHCreateDataObject = shell32.NewProc("SHCreateDataObject")
	procILCreateFromPathW  = shell32.NewProc("ILCreateFromPathW")
	procILFree             = shell32.NewProc("ILFree")
	procGlobalAlloc        = kernel32.NewProc("GlobalAlloc")
	procGlobalLock         = kernel32.NewProc("GlobalLock")
	procGlobalUnlock       = kernel32.NewProc("GlobalUnlock")
	procGlobalFree         = kernel32.NewProc("GlobalFree")
	procGetAsyncKeyState   = user32.NewProc("GetAsyncKeyState")
	procGetCapture         = user32.NewProc("GetCapture")
	procReleaseCapture     = user32.NewProc("ReleaseCapture")
	procSetTimer           = user32.NewProc("SetTimer")
	procKillTimer          = user32.NewProc("KillTimer")
	procPostMessage        = user32.NewProc("PostMessageW")
	procDragCursorPos      = user32.NewProc("GetCursorPos")
	procDragScreenToClient = user32.NewProc("ScreenToClient")
	nativeDragTimers       sync.Map
	nativeDragTimerProc    = windows.NewCallback(nativeDragTimerTick)
	nativeDragWakeMessage  atomic.Uint32
	nativeDragWakeSources  sync.Map

	iidIUnknown = windows.GUID{Data1: 0x00000000, Data2: 0x0000, Data3: 0x0000, Data4: [8]byte{0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}}
	iidIDataObj = windows.GUID{Data1: 0x0000010e, Data2: 0x0000, Data3: 0x0000, Data4: [8]byte{0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}}
	iidDropSrc  = windows.GUID{Data1: 0x00000121, Data2: 0x0000, Data3: 0x0000, Data4: [8]byte{0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}}
)

type dropSourceVtbl struct {
	queryInterface uintptr
	addRef         uintptr
	release        uintptr
	queryContinue  uintptr
	giveFeedback   uintptr
}

type dropSource struct {
	lpVtbl      *dropSourceVtbl
	refs        uint32
	started     time.Time
	ownerWindow uintptr
	state       nativeDragState
	wakeID      uintptr
}

var nativeDropSourceVtbl = dropSourceVtbl{
	queryInterface: windows.NewCallback(dropSourceQueryInterface),
	addRef:         windows.NewCallback(dropSourceAddRef),
	release:        windows.NewCallback(dropSourceRelease),
	queryContinue:  windows.NewCallback(dropSourceQueryContinueDrag),
	giveFeedback:   windows.NewCallback(dropSourceGiveFeedback),
}

func beginNativeFileDragOnUIThread(path string, ownerWindow uintptr) error {
	cleanPath := strings.TrimSpace(path)
	if cleanPath == "" {
		return fmt.Errorf("drag file path is empty")
	}
	pathPtr, err := windows.UTF16PtrFromString(cleanPath)
	if err != nil {
		return err
	}

	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	// An asynchronous WebView binding can arrive after mouseup. Never acquire
	// native capture for an already finished gesture.
	asyncState, _, _ := procGetAsyncKeyState.Call(virtualKeyLeftButton)
	if uint16(asyncState)&0x8000 == 0 {
		return nil
	}
	// We are now on the window's input thread: release WebView's original
	// mousedown capture before OLE takes over that same input queue.
	procReleaseCapture.Call()
	defer procReleaseCapture.Call()

	hr, _, _ := procOleInitialize.Call(0)
	if failedHRESULT(hr) {
		return fmt.Errorf("OleInitialize failed: 0x%08x", uint32(hr))
	}
	if hr == sOK || hr == sFalse {
		defer procOleUninitialize.Call()
	}

	pidl, _, _ := procILCreateFromPathW.Call(uintptr(unsafe.Pointer(pathPtr)))
	if pidl == 0 {
		return fmt.Errorf("ILCreateFromPathW failed")
	}
	defer procILFree.Call(pidl)

	apidl := pidl
	var dataObject uintptr
	hr, _, _ = procSHCreateDataObject.Call(
		0,
		1,
		uintptr(unsafe.Pointer(&apidl)),
		0,
		uintptr(unsafe.Pointer(&iidIDataObj)),
		uintptr(unsafe.Pointer(&dataObject)),
	)
	if failedHRESULT(hr) || dataObject == 0 {
		return fmt.Errorf("SHCreateDataObject failed: 0x%08x", uint32(hr))
	}
	defer releaseIUnknown(dataObject)
	if err := addHDropFormat(dataObject, cleanPath); err != nil {
		return err
	}

	source := &dropSource{lpVtbl: &nativeDropSourceVtbl, refs: 1, started: time.Now(), ownerWindow: ownerWindow}
	wakeName, _ := windows.UTF16PtrFromString("ImageStudio.NativeFileDrag.Wake")
	wakeMessage, _, wakeErr := procRegisterDragMessage.Call(uintptr(unsafe.Pointer(wakeName)))
	if wakeMessage == 0 {
		return fmt.Errorf("register drag watchdog message: %v", wakeErr)
	}
	nativeDragWakeMessage.Store(uint32(wakeMessage))
	source.wakeID = uintptr(nativeDragUICallID.Add(1))
	nativeDragWakeSources.Store(source.wakeID, source)
	defer nativeDragWakeSources.Delete(source.wakeID)
	timer, _, timerErr := procSetTimer.Call(0, 0, 100, nativeDragTimerProc)
	if timer == 0 {
		return fmt.Errorf("SetTimer for native drag failed: %v", timerErr)
	}
	nativeDragTimers.Store(timer, source)
	defer func() {
		procKillTimer.Call(0, timer)
		nativeDragTimers.Delete(timer)
	}()
	var effect uint32
	hr, _, _ = procDoDragDrop.Call(
		dataObject,
		uintptr(unsafe.Pointer(source)),
		dropEffectCopy,
		uintptr(unsafe.Pointer(&effect)),
	)
	runtime.KeepAlive(source)
	if hr == dragDropSDrop || hr == dragDropSCancel {
		return nil
	}
	if failedHRESULT(hr) {
		return fmt.Errorf("DoDragDrop failed: 0x%08x", uint32(hr))
	}
	return nil
}

type formatEtc struct {
	cfFormat uint16
	ptd      uintptr
	dwAspect uint32
	lindex   int32
	tymed    uint32
}

type stgMedium struct {
	tymed          uint32
	data           uintptr
	pUnkForRelease uintptr
}

type dataObjectVtbl struct {
	queryInterface        uintptr
	addRef                uintptr
	release               uintptr
	getData               uintptr
	getDataHere           uintptr
	queryGetData          uintptr
	getCanonicalFormatEtc uintptr
	setData               uintptr
}

func addHDropFormat(dataObject uintptr, path string) error {
	// SHCreateDataObject guarantees a Shell ID list, but some third-party file
	// managers only accept existing files advertised through CF_HDROP.
	payload, err := buildHDropPayload(path)
	if err != nil {
		return err
	}
	hGlobal, _, allocErr := procGlobalAlloc.Call(globalAllocMoveableZeroInit, uintptr(len(payload)))
	if hGlobal == 0 {
		return fmt.Errorf("GlobalAlloc for CF_HDROP failed: %v", allocErr)
	}

	locked, _, lockErr := procGlobalLock.Call(hGlobal)
	if locked == 0 {
		procGlobalFree.Call(hGlobal)
		return fmt.Errorf("GlobalLock for CF_HDROP failed: %v", lockErr)
	}
	copy(unsafe.Slice((*byte)(unsafe.Pointer(locked)), len(payload)), payload)
	procGlobalUnlock.Call(hGlobal)
	runtime.KeepAlive(payload)

	format := formatEtc{
		cfFormat: cfHDrop,
		dwAspect: dvAspectContent,
		lindex:   -1,
		tymed:    tymedHGlobal,
	}
	medium := stgMedium{
		tymed: tymedHGlobal,
		data:  hGlobal,
	}
	vtbl := *(**dataObjectVtbl)(unsafe.Pointer(dataObject))
	if vtbl == nil || vtbl.setData == 0 {
		procGlobalFree.Call(hGlobal)
		return fmt.Errorf("IDataObject.SetData is unavailable")
	}
	hr, _, _ := syscall.SyscallN(
		vtbl.setData,
		dataObject,
		uintptr(unsafe.Pointer(&format)),
		uintptr(unsafe.Pointer(&medium)),
		1,
	)
	runtime.KeepAlive(format)
	runtime.KeepAlive(medium)
	if failedHRESULT(hr) {
		procGlobalFree.Call(hGlobal)
		return fmt.Errorf("IDataObject.SetData(CF_HDROP) failed: 0x%08x", uint32(hr))
	}
	return nil
}

func dropSourceQueryInterface(this uintptr, riid uintptr, ppv uintptr) uintptr {
	if ppv == 0 {
		return eNoInterface
	}
	requested := (*windows.GUID)(unsafe.Pointer(riid))
	if *requested == iidIUnknown || *requested == iidDropSrc {
		*(*uintptr)(unsafe.Pointer(ppv)) = this
		dropSourceAddRef(this)
		return sOK
	}
	*(*uintptr)(unsafe.Pointer(ppv)) = 0
	return eNoInterface
}

func dropSourceAddRef(this uintptr) uintptr {
	source := (*dropSource)(unsafe.Pointer(this))
	return uintptr(atomic.AddUint32(&source.refs, 1))
}

func dropSourceRelease(this uintptr) uintptr {
	source := (*dropSource)(unsafe.Pointer(this))
	next := atomic.AddUint32(&source.refs, ^uint32(0))
	return uintptr(next)
}

func dropSourceQueryContinueDrag(this uintptr, escapePressed uintptr, keyState uintptr) uintptr {
	if this == 0 {
		return dragDropSCancel
	}
	source := (*dropSource)(unsafe.Pointer(this))
	switch source.state.query(escapePressed != 0 || nativeDragKeyDown(virtualKeyEscape), keyState&mouseKeyStateLeftButtonDown != 0, nativeDragKeyDown(virtualKeyLeftButton), time.Since(source.started)) {
	case nativeDragCancel:
		return dragDropSCancel
	case nativeDragDrop:
		return dragDropSDrop
	}
	return sOK
}

func nativeDragTimerTick(_ uintptr, _ uintptr, timer uintptr, _ uintptr) uintptr {
	value, ok := nativeDragTimers.Load(timer)
	if !ok {
		return 0
	}
	source := value.(*dropSource)
	// Once OLE has accepted the terminal action it may still pump messages in
	// the target's Drop/DragLeave (e.g. an overwrite dialog). Do not inject any
	// more input into that phase; the guard stays held until cleanup returns.
	if source.state.acknowledged {
		return 0
	}
	capture, _, _ := procGetCapture.Call()
	leftDown := nativeDragKeyDown(virtualKeyLeftButton)
	// Poll physical input even when no further mouse messages arrive. Losing
	// capture also cancels the drag; the owner HWND still wakes the OLE loop.
	action := source.state.update(nativeDragKeyDown(virtualKeyEscape) || capture == 0, leftDown, leftDown, time.Since(source.started))
	if action == nativeDragContinue {
		return 0
	}
	// Queue a private message, not an Escape/key release that could escape
	// into normal application handling after the OLE loop finishes.
	procPostMessage.Call(source.ownerWindow, uintptr(nativeDragWakeMessage.Load()), source.wakeID, 0)
	return 0
}

// The UI thread's WH_GETMESSAGE hook translates the wake only while OLE still
// needs to consume a terminal action. Late wakes become WM_NULL, including
// wakes pumped by a target's Drop dialog or after the native call has returned.
func translateNativeDragWake(msg *dragUIMessage) {
	value, ok := nativeDragWakeSources.Load(msg.wParam)
	msg.message = 0
	if !ok {
		return
	}
	source := value.(*dropSource)
	if msg.hwnd != source.ownerWindow || source.state.acknowledged || source.state.action == nativeDragContinue {
		return
	}
	if source.state.action == nativeDragDrop {
		capture, _, _ := procGetCapture.Call()
		var point struct{ x, y int32 }
		ok, _, _ := procDragCursorPos.Call(uintptr(unsafe.Pointer(&point)))
		if capture != 0 && ok != 0 {
			ok, _, _ = procDragScreenToClient.Call(capture, uintptr(unsafe.Pointer(&point)))
			if ok != 0 {
				msg.hwnd = capture
				msg.message = uint32(wmLeftButtonUp)
				msg.wParam = 0
				msg.lParam = uintptr(uint32(uint16(point.x)) | uint32(uint16(point.y))<<16)
				return
			}
		}
		// Cannot safely deliver the drop at the current pointer location.
		source.state.action = nativeDragCancel
	}
	msg.message = uint32(wmKeyDown)
	msg.wParam = virtualKeyEscape
	msg.lParam = 1
}

func nativeDragKeyDown(key uintptr) bool {
	state, _, _ := procGetAsyncKeyState.Call(key)
	return uint16(state)&0x8000 != 0
}

func dropSourceGiveFeedback(_ uintptr, _ uintptr) uintptr {
	return dragDropSUseDefaultCursors
}

type iUnknownVtbl struct {
	queryInterface uintptr
	addRef         uintptr
	release        uintptr
}

func releaseIUnknown(ptr uintptr) {
	if ptr == 0 {
		return
	}
	vtbl := *(**iUnknownVtbl)(unsafe.Pointer(ptr))
	syscall.SyscallN(vtbl.release, ptr)
}

func failedHRESULT(hr uintptr) bool {
	return uint32(hr)&0x80000000 != 0
}
