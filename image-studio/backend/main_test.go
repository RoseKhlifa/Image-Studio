package backend

import (
	"fmt"
	"os"
	"testing"
)

// TestMain points every app data directory at a throwaway folder. Without it
// Windows resolves the data root through the registry, so the tests would
// write images into, and clean caches out of, the developer's real
// Documents\Image Studio.
func TestMain(m *testing.M) {
	root, err := os.MkdirTemp("", "image-studio-backend-test-")
	if err != nil {
		fmt.Fprintln(os.Stderr, "create test data root:", err)
		os.Exit(1)
	}
	if err := os.Setenv(dataRootOverrideEnv, root); err != nil {
		fmt.Fprintln(os.Stderr, "set test data root:", err)
		os.Exit(1)
	}
	code := m.Run()
	_ = os.RemoveAll(root)
	os.Exit(code)
}
