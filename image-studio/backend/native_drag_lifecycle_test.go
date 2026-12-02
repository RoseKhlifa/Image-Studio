package backend

import (
	"errors"
	"strings"
	"testing"
)

func TestNativeDragGuardReleasedAfterNativeReturn(t *testing.T) {
	s := NewService()
	for _, outcome := range []struct {
		name string
		err  error
	}{
		{"drop", nil},
		{"escape", nil},
		{"release outside target", nil},
		{"deadline cancellation", nil},
		{"initialization failure", errors.New("OleInitialize failed")},
		{"OLE failure", errors.New("DoDragDrop failed")},
	} {
		t.Run(outcome.name, func(t *testing.T) {
			entered, finish := make(chan struct{}), make(chan struct{})
			done := make(chan error, 1)
			go func() {
				done <- s.runNativeFileDrag("result.png", func(path string) error {
					if path != "result.png" {
						return errors.New("path changed")
					}
					close(entered)
					<-finish // Native cleanup has not finished, even if cancellation was requested.
					return outcome.err
				})
			}()
			<-entered
			err := s.runNativeFileDrag("other.png", func(string) error {
				t.Error("concurrent native drag entered")
				return nil
			})
			if err == nil || !strings.Contains(err.Error(), "已有文件正在拖动") {
				t.Errorf("expected reentry protection, got %v", err)
			}
			close(finish)
			if err := <-done; err != outcome.err {
				t.Fatalf("native result = %v, want %v", err, outcome.err)
			}
			called := false
			if err := s.runNativeFileDrag("next.png", func(string) error { called = true; return nil }); err != nil || !called {
				t.Fatalf("next drag not admitted after native return: called=%v err=%v", called, err)
			}
		})
	}
}

func TestNativeDragGuardReleasedAfterPanic(t *testing.T) {
	s := NewService()
	func() {
		defer func() {
			if recover() == nil {
				t.Error("expected panic")
			}
		}()
		_ = s.runNativeFileDrag("result.png", func(string) error { panic("native failure") })
	}()
	if err := s.runNativeFileDrag("next.png", func(string) error { return nil }); err != nil {
		t.Fatalf("guard leaked after panic: %v", err)
	}
}

func TestNativeDragQueuedCallCannotStartAfterCancellation(t *testing.T) {
	s := NewService()
	called := false
	call := newNativeDragCall(func() error { called = true; return nil })
	queueTimeout := errors.New("UI queue timed out")
	err := s.runNativeFileDrag("result.png", func(string) error {
		if !call.cancelBeforeStart() {
			t.Fatal("queued call could not be cancelled")
		}
		return queueTimeout
	})
	if err != queueTimeout {
		t.Fatalf("expected queue error, got %v", err)
	}
	if err := s.runNativeFileDrag("next.png", func(string) error {
		call.execute() // Delayed UI message from the previous request.
		return nil
	}); err != nil || called {
		t.Fatalf("stale UI request started a second OLE operation: called=%v err=%v", called, err)
	}
}
