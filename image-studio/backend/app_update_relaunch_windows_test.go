//go:build windows

package backend

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRemoveAppUpdateLeftoversWindows(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "image-studio.exe")
	leftovers := []string{exe + ".old", exe + ".new", exe + ".old-1765000000"}
	for _, p := range append([]string{exe, filepath.Join(dir, "notes.txt")}, leftovers...) {
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	removeAppUpdateLeftovers(exe)
	for _, p := range leftovers {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("%s was not removed", p)
		}
	}
	for _, p := range []string{exe, filepath.Join(dir, "notes.txt")} {
		if _, err := os.Stat(p); err != nil {
			t.Fatalf("%s must stay: %v", p, err)
		}
	}
}
