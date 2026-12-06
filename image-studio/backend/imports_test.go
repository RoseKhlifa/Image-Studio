package backend

import (
	"bytes"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeTestPNG(t *testing.T, path string, shade uint8) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 4))
	for i := range img.Pix {
		img.Pix[i] = shade
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, buf.Bytes(), secureFileMode); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// importsEntries lists the names in the imports folder that start with prefix.
func importsEntries(t *testing.T, prefix string) []string {
	t.Helper()
	dir, err := importsDir()
	if err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	var names []string
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), prefix) {
			names = append(names, entry.Name())
		}
	}
	return names
}

func TestAdoptPickedImageCopiesOutsideFilesIntoImports(t *testing.T) {
	svc := NewService()
	outside := filepath.Join(t.TempDir(), "My Photo.png")
	data := writeTestPNG(t, outside, 200)

	adopted, err := svc.adoptPickedImage(outside)
	if err != nil {
		t.Fatalf("adopt outside file: %v", err)
	}
	dir, err := importsDir()
	if err != nil {
		t.Fatal(err)
	}
	resolvedDir, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !isWithinRoot(adopted, resolvedDir) {
		t.Fatalf("copy should land in imports, got %s", adopted)
	}
	if name := filepath.Base(adopted); !strings.HasPrefix(name, "My-Photo-") || filepath.Ext(name) != ".png" {
		t.Fatalf("copy should keep the original stem and type, got %s", name)
	}
	if got, err := os.ReadFile(adopted); err != nil || !bytes.Equal(got, data) {
		t.Fatalf("copy should match the original (err %v)", err)
	}
	if _, err := os.Stat(outside); err != nil {
		t.Fatalf("the original must stay where it was: %v", err)
	}
	if _, err := svc.ensureManagedReadablePath(adopted, managedImageFile); err != nil {
		t.Fatalf("the copy must pass the managed-path check: %v", err)
	}

	again, err := svc.adoptPickedImage(outside)
	if err != nil {
		t.Fatalf("adopt the same file again: %v", err)
	}
	if again != adopted {
		t.Fatalf("picking the same file twice should reuse one copy: %s vs %s", again, adopted)
	}
	if names := importsEntries(t, "My-Photo-"); len(names) != 1 {
		t.Fatalf("expected one copy, found %v", names)
	}
	if names := importsEntries(t, ".pick-"); len(names) != 0 {
		t.Fatalf("temporary files left behind: %v", names)
	}

	same, err := svc.adoptPickedImage(adopted)
	if err != nil || same != adopted {
		t.Fatalf("a file already in imports is used where it is, got %q (err %v)", same, err)
	}

	// Same name, new content: a new copy, the old one stays for the history
	// records that point at it.
	writeTestPNG(t, outside, 10)
	changed, err := svc.adoptPickedImage(outside)
	if err != nil {
		t.Fatalf("adopt the edited file: %v", err)
	}
	if changed == adopted {
		t.Fatalf("different content must not reuse the old copy")
	}
	if _, err := os.Stat(adopted); err != nil {
		t.Fatalf("the earlier copy must stay: %v", err)
	}
}

func TestAdoptPickedImageLeavesUnusableFilesAlone(t *testing.T) {
	svc := NewService()
	outside := t.TempDir()

	unknown := filepath.Join(outside, "scan.bmp")
	if err := os.WriteFile(unknown, append([]byte("BM"), make([]byte, 64)...), secureFileMode); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.adoptPickedImage(unknown); err == nil {
		t.Fatalf("bytes guessExt cannot place must not be copied as .png")
	}
	if names := importsEntries(t, "scan-"); len(names) != 0 {
		t.Fatalf("nothing should be copied, found %v", names)
	}

	huge := filepath.Join(outside, "huge.png")
	f, err := os.Create(huge)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Truncate(maxDialogReadBytes + 1); err != nil {
		f.Close()
		t.Fatal(err)
	}
	f.Close()
	if _, err := svc.adoptPickedImage(huge); err == nil {
		t.Fatalf("files over the dialog limit must not be copied")
	}

	empty := filepath.Join(outside, "empty.png")
	if err := os.WriteFile(empty, nil, secureFileMode); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.adoptPickedImage(empty); err == nil {
		t.Fatalf("empty files must not be copied")
	}
	if _, err := svc.adoptPickedImage(filepath.Join(outside, "missing.png")); err == nil {
		t.Fatalf("a missing file must fail")
	}
}
