package backend

import "time"

const nativeDragMaxDuration = 30 * time.Second

type nativeDragAction uint8

const (
	nativeDragContinue nativeDragAction = iota
	nativeDragDrop
	nativeDragCancel
)

func nativeDragNextAction(escape, leftButtonDown, asyncLeftButtonDown bool, elapsed time.Duration) nativeDragAction {
	if escape || elapsed >= nativeDragMaxDuration {
		return nativeDragCancel
	}
	if !leftButtonDown || !asyncLeftButtonDown {
		return nativeDragDrop
	}
	return nativeDragContinue
}

// Once input has ended the gesture, a later button press must not resurrect
// that same OLE operation while its termination message is still queued.
type nativeDragState struct {
	action       nativeDragAction
	acknowledged bool
}

func (s *nativeDragState) update(escape, leftDown, asyncDown bool, elapsed time.Duration) nativeDragAction {
	if s.action == nativeDragContinue {
		s.action = nativeDragNextAction(escape, leftDown, asyncDown, elapsed)
	}
	return s.action
}

func (s *nativeDragState) query(escape, leftDown, asyncDown bool, elapsed time.Duration) nativeDragAction {
	action := s.update(escape, leftDown, asyncDown, elapsed)
	if action != nativeDragContinue {
		s.acknowledged = true
	}
	return action
}
