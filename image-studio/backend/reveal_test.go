package backend

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRevealTargetAcceptsExistingAbsoluteFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "image 1.png")
	if err := os.WriteFile(file, []byte("png"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := revealTarget(file)
	if err != nil {
		t.Fatalf("revealTarget(%q) error: %v", file, err)
	}
	if got != filepath.Clean(file) {
		t.Fatalf("revealTarget(%q) = %q, want %q", file, got, filepath.Clean(file))
	}
}

func TestRevealTargetRejectsBadPaths(t *testing.T) {
	dir := t.TempDir()
	cases := map[string]string{
		"empty":    "",
		"blank":    "   ",
		"relative": filepath.Join("images", "a.png"),
		"quote":    filepath.Join(dir, `a" /root,C:\x.png`),
		"newline":  filepath.Join(dir, "a\n.png"),
		"control":  filepath.Join(dir, "a\x01.png"),
		"missing":  filepath.Join(dir, "missing.png"),
	}
	for name, path := range cases {
		t.Run(name, func(t *testing.T) {
			if got, err := revealTarget(path); err == nil {
				t.Fatalf("revealTarget(%q) = %q, want an error", path, got)
			}
		})
	}
}
