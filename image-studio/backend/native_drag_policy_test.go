package backend

import (
	"testing"
	"time"
)

func TestNativeDragStopsOnReleaseEscapeAndDeadline(t *testing.T) {
	for _, tc := range []struct {
		name                        string
		escape, leftDown, asyncDown bool
		elapsed                     time.Duration
		want                        nativeDragAction
	}{
		{"held", false, true, true, time.Second, nativeDragContinue},
		{"released", false, false, true, time.Second, nativeDragDrop},
		{"missed mouseup", false, true, false, time.Second, nativeDragDrop},
		{"escape", true, true, true, time.Second, nativeDragCancel},
		{"deadline", false, true, true, nativeDragMaxDuration, nativeDragCancel},
		{"expired release", false, false, false, nativeDragMaxDuration, nativeDragCancel},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := nativeDragNextAction(tc.escape, tc.leftDown, tc.asyncDown, tc.elapsed); got != tc.want {
				t.Fatalf("drag action=%v want %v", got, tc.want)
			}
		})
	}
}

func TestNativeDragTerminalStateSurvivesNewInput(t *testing.T) {
	for _, tc := range []struct {
		name    string
		escape  bool
		left    bool
		async   bool
		elapsed time.Duration
		want    nativeDragAction
	}{
		{"missed button-up", false, true, false, time.Second, nativeDragDrop},
		{"polled Escape", true, true, true, time.Second, nativeDragCancel},
		{"stationary deadline", false, true, true, nativeDragMaxDuration, nativeDragCancel},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := nativeDragState{}
			if got := s.update(tc.escape, tc.left, tc.async, tc.elapsed); got != tc.want {
				t.Fatalf("terminal state = %v, want %v", got, tc.want)
			}
			// OLE may see another left-button press before consuming the wake.
			if got := s.update(false, true, true, tc.elapsed+time.Millisecond); got != tc.want {
				t.Fatalf("new input revived ended drag: %v", got)
			}
		})
	}
}

func TestNativeDragWatchdogStopsAfterOLEAcknowledgesTermination(t *testing.T) {
	for _, cancelled := range []bool{false, true} {
		s := nativeDragState{}
		want := nativeDragDrop
		if cancelled {
			want = nativeDragCancel
		}
		if s.query(false, true, true, 0) != nativeDragContinue || s.acknowledged {
			t.Fatal("active drag was acknowledged as ended")
		}
		// Timer observes a release/Escape before OLE has processed it.
		if s.update(cancelled, false, false, time.Second) != want || s.acknowledged {
			t.Fatal("timer must keep waking until OLE consumes the terminal action")
		}
		if s.query(false, true, true, time.Second) != want || !s.acknowledged {
			t.Fatal("OLE did not acknowledge the latched action")
		}
		// A target may still be showing a dialog long after the drop began.
		if s.update(false, true, true, time.Minute) != want || !s.acknowledged {
			t.Fatal("watchdog restarted during target drop handling")
		}
	}
}
