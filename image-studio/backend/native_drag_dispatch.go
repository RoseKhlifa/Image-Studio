package backend

import (
	"fmt"
	"sync"
)

// A queued UI call may time out before the window pumps its message. Once it
// starts, however, its caller must wait for native cleanup before releasing the
// service guard. This also prevents a late queued message starting a stale drag.
type nativeDragCall struct {
	mu      sync.Mutex
	claimed bool
	run     func() error
	done    chan error
}

func newNativeDragCall(run func() error) *nativeDragCall {
	return &nativeDragCall{run: run, done: make(chan error, 1)}
}

func (c *nativeDragCall) claim() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.claimed {
		return false
	}
	c.claimed = true
	return true
}

func (c *nativeDragCall) cancelBeforeStart() bool {
	return c.claim()
}

func (c *nativeDragCall) execute() {
	if !c.claim() {
		return
	}
	var err error
	defer func() {
		if value := recover(); value != nil {
			err = fmt.Errorf("native drag failed: %v", value)
		}
		c.done <- err
	}()
	err = c.run()
}
