package backend

import (
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func TestNativeDragCallWaitsForRunningCleanup(t *testing.T) {
	entered, finish := make(chan struct{}), make(chan struct{})
	errNative := errors.New("OLE failed")
	call := newNativeDragCall(func() error { close(entered); <-finish; return errNative })
	go call.execute()
	<-entered
	if call.cancelBeforeStart() {
		t.Error("running native call must not time out as queued")
	}
	select {
	case <-call.done:
		t.Error("native result returned before cleanup")
	default:
	}
	close(finish)
	if err := <-call.done; err != errNative {
		t.Fatalf("lost native error: %v", err)
	}
}

func TestNativeDragCallCancellationRacesWithUIMessage(t *testing.T) {
	for i := 0; i < 200; i++ {
		var called atomic.Int32
		call := newNativeDragCall(func() error { called.Add(1); return nil })
		start := make(chan struct{})
		var cancelled bool
		var wg sync.WaitGroup
		wg.Add(2)
		go func() { defer wg.Done(); <-start; cancelled = call.cancelBeforeStart() }()
		go func() { defer wg.Done(); <-start; call.execute() }()
		close(start)
		wg.Wait()
		call.execute() // A duplicate message cannot execute again.
		want := int32(1)
		if cancelled {
			want = 0
		}
		if called.Load() != want {
			t.Fatalf("cancelled=%v calls=%d", cancelled, called.Load())
		}
		if !cancelled {
			if err := <-call.done; err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestNativeDragCallPanicUnblocksCaller(t *testing.T) {
	call := newNativeDragCall(func() error { panic("test failure") })
	call.execute()
	err := <-call.done
	if err == nil || !strings.Contains(err.Error(), "test failure") {
		t.Fatalf("panic did not return an error: %v", err)
	}
}
