package backend

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	compat "image-studio/shared/compat"
)

// newLibraryTestService gives each test its own data root, so libraries and
// output folders never leak between tests.
func newLibraryTestService(t *testing.T) (*Service, string) {
	t.Helper()
	root := filepath.Join(t.TempDir(), "Image Studio")
	t.Setenv(dataRootOverrideEnv, root)
	svc := NewService()
	t.Cleanup(svc.closeLibrary)
	return svc, root
}

func samplePNGBase64(t *testing.T) string {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 64, 48))
	for y := 0; y < 48; y++ {
		for x := 0; x < 64; x++ {
			img.Set(x, y, color.RGBA{R: uint8(x * 4), G: uint8(y * 5), B: 120, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}

func storedDoc(t *testing.T, svc *Service, id string) map[string]any {
	t.Helper()
	store, err := svc.libraryStore()
	if err != nil {
		t.Fatal(err)
	}
	raw, ok, err := store.GetHistory(t.Context(), id)
	if err != nil || !ok {
		t.Fatalf("GetHistory(%s) = %v, %v", id, ok, err)
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	return doc
}

func rawItems(t *testing.T, items ...map[string]any) []json.RawMessage {
	t.Helper()
	out := make([]json.RawMessage, 0, len(items))
	for _, item := range items {
		raw, err := json.Marshal(item)
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, raw)
	}
	return out
}

func TestLibraryHistoryPutWritesInlineImagesToFiles(t *testing.T) {
	svc, root := newLibraryTestService(t)
	b64 := samplePNGBase64(t)
	item := map[string]any{
		"id": "1a2b3c4d-9e8f-remote", "createdAt": 1733312345678, "mode": "generate", "prompt": "一只猫 in the rain",
		"outputFormat": "png", "imageB64": b64, "savedPath": "memory://image/1", "previewUrl": "data:image/png;base64,xyz",
		"imageId": "img-1", "fullUrl": "/media/full/img-1", "imageBlob": map[string]any{}, "previewOnly": true,
	}
	if err := svc.LibraryHistoryPut(rawItems(t, item)); err != nil {
		t.Fatal(err)
	}
	doc := storedDoc(t, svc, "1a2b3c4d-9e8f-remote")
	for _, gone := range []string{"imageB64", "previewUrl", "imageId", "fullUrl", "imageBlob"} {
		if _, ok := doc[gone]; ok {
			t.Fatalf("stored item still has %s: %v", gone, doc)
		}
	}
	saved, _ := doc["savedPath"].(string)
	if filepath.Dir(saved) != filepath.Join(root, "images") || !strings.HasSuffix(saved, ".png") || !strings.Contains(filepath.Base(saved), "1a2b3c") {
		t.Fatalf("savedPath = %q, want a png under %s named after the item", saved, filepath.Join(root, "images"))
	}
	data, err := os.ReadFile(saved)
	if err != nil {
		t.Fatal(err)
	}
	if want, _ := base64.StdEncoding.DecodeString(b64); !bytes.Equal(data, want) {
		t.Fatal("written image differs from the base64 data")
	}
	thumb, _ := doc["thumbPath"].(string)
	if filepath.Dir(thumb) != filepath.Join(root, "thumbs") || !strings.HasSuffix(thumb, ".avif") {
		t.Fatalf("thumbPath = %q", thumb)
	}
	if _, err := os.Stat(thumb); err != nil {
		t.Fatalf("thumbnail missing: %v", err)
	}
	if doc["prompt"] != "一只猫 in the rain" || doc["previewOnly"] != true {
		t.Fatalf("other fields must be kept: %v", doc)
	}
	// The generated file can be served like any other result.
	if _, err := svc.RegisterMediaAsset(saved, thumb); err != nil {
		t.Fatalf("RegisterMediaAsset on the written file: %v", err)
	}
}

func TestLibraryHistoryPutReusesTheFileWrittenBefore(t *testing.T) {
	svc, root := newLibraryTestService(t)
	item := map[string]any{"id": "same", "createdAt": 1000, "mode": "edit", "prompt": "p", "imageB64": samplePNGBase64(t), "savedPath": "memory://x"}
	if err := svc.LibraryHistoryPut(rawItems(t, item)); err != nil {
		t.Fatal(err)
	}
	first := storedDoc(t, svc, "same")["savedPath"]
	// Saved again from memory: still the in-memory path and the base64 copy,
	// or with the image data already dropped.
	item["prompt"] = "updated"
	if err := svc.LibraryHistoryPut(rawItems(t, item)); err != nil {
		t.Fatal(err)
	}
	delete(item, "imageB64")
	if err := svc.LibraryHistoryPut(rawItems(t, item)); err != nil {
		t.Fatal(err)
	}
	doc := storedDoc(t, svc, "same")
	if doc["savedPath"] != first || doc["prompt"] != "updated" {
		t.Fatalf("stored item = %v, want savedPath %v and the new prompt", doc, first)
	}
	entries, err := os.ReadDir(filepath.Join(root, "images"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatalf("images folder has %d files, want 1", len(entries))
	}
}

func TestLibraryHistoryPutKeepsFileBackedItemsAndDropsInlineCopies(t *testing.T) {
	svc, root := newLibraryTestService(t)
	imagesDir := filepath.Join(root, "images")
	if err := os.MkdirAll(imagesDir, secureDirMode); err != nil {
		t.Fatal(err)
	}
	onDisk := filepath.Join(imagesDir, "local.png")
	if err := os.WriteFile(onDisk, []byte("png"), secureFileMode); err != nil {
		t.Fatal(err)
	}
	items := rawItems(t,
		map[string]any{"id": "local", "createdAt": 5, "prompt": "a", "savedPath": onDisk, "imageB64": "QUJD"},
		map[string]any{"id": "gone", "createdAt": 6, "prompt": "b", "savedPath": filepath.Join(imagesDir, "deleted.png")},
		map[string]any{"prompt": "no id", "createdAt": 7},
		map[string]any{"id": "no-time", "prompt": "c"},
	)
	if err := svc.LibraryHistoryPut(items); err != nil {
		t.Fatal(err)
	}
	local := storedDoc(t, svc, "local")
	if local["savedPath"] != onDisk {
		t.Fatalf("savedPath changed: %v", local)
	}
	if _, ok := local["imageB64"]; ok {
		t.Fatal("inline copy kept for an item whose file exists")
	}
	if gone := storedDoc(t, svc, "gone"); gone["savedPath"] != filepath.Join(imagesDir, "deleted.png") {
		t.Fatalf("metadata-only item changed: %v", gone)
	}
	status, err := svc.LibraryStatus()
	if err != nil {
		t.Fatal(err)
	}
	if status.HistoryCount != 2 {
		t.Fatalf("stored %d items, want the 2 valid ones", status.HistoryCount)
	}
	entries, _ := os.ReadDir(imagesDir)
	if len(entries) != 1 {
		t.Fatalf("images folder has %d files, want only the existing one", len(entries))
	}
}

func TestLibraryHistoryPutKeepsUndecodableImagesInline(t *testing.T) {
	svc, _ := newLibraryTestService(t)
	if err := svc.LibraryHistoryPut(rawItems(t, map[string]any{"id": "bad", "createdAt": 9, "prompt": "x", "imageB64": "%%% not base64 %%%"})); err != nil {
		t.Fatal(err)
	}
	if doc := storedDoc(t, svc, "bad"); doc["imageB64"] != "%%% not base64 %%%" {
		t.Fatalf("image data was dropped: %v", doc)
	}
}

func TestLibraryStatusAndWebImportMarker(t *testing.T) {
	svc, root := newLibraryTestService(t)
	status, err := svc.LibraryStatus()
	if err != nil {
		t.Fatal(err)
	}
	if status.Path != filepath.Join(root, "library", "library.db") || status.WebImportedAt != 0 {
		t.Fatalf("fresh status = %+v", status)
	}
	if err := svc.LibrarySettingsUpdate(map[string]string{"gptcodex.theme": "dark"}, nil); err != nil {
		t.Fatal(err)
	}
	if err := svc.LibraryMarkWebImported(); err != nil {
		t.Fatal(err)
	}
	status, err = svc.LibraryStatus()
	if err != nil {
		t.Fatal(err)
	}
	if status.SettingsCount != 1 || status.WebImportedAt <= 0 {
		t.Fatalf("status = %+v", status)
	}
}

func TestSaveCompatibilityStateTakesHistoryFromImportedLibrary(t *testing.T) {
	svc, root := newLibraryTestService(t)
	if err := svc.LibraryHistoryPut(rawItems(t,
		map[string]any{"id": "lib-1", "createdAt": 10, "prompt": "from library", "mode": "generate", "size": "1024x1024", "quality": "high"},
	)); err != nil {
		t.Fatal(err)
	}
	statePath := filepath.Join(root, "compat", "state.json")
	load := func() compat.State {
		t.Helper()
		state, err := compat.Load(statePath)
		if err != nil {
			t.Fatal(err)
		}
		return state
	}

	// Before the webview's history is imported the frontend's copy is kept.
	sent := compat.State{UpdatedAt: 1, History: []compat.HistoryItem{{ID: "web-1", Prompt: "from webview", CreatedAt: 5}}}
	if err := svc.SaveCompatibilityState(sent); err != nil {
		t.Fatal(err)
	}
	if got := load().History; len(got) != 1 || got[0].ID != "web-1" {
		t.Fatalf("history before import = %+v", got)
	}

	if err := svc.LibraryMarkWebImported(); err != nil {
		t.Fatal(err)
	}
	if err := svc.SaveCompatibilityState(compat.State{UpdatedAt: 2, History: []compat.HistoryItem{}}); err != nil {
		t.Fatal(err)
	}
	got := load().History
	if len(got) != 1 || got[0].ID != "lib-1" || got[0].Prompt != "from library" {
		t.Fatalf("history after import = %+v", got)
	}
}

func TestStorageStatusListsEachDiskOnceAndFlagsLowSpace(t *testing.T) {
	usage := func(path string) (uint64, uint64, string, error) {
		switch {
		case strings.Contains(path, "missing"):
			return 0, 0, "", errors.New("no such disk")
		case strings.Contains(path, "small"):
			return 200 << 20, 64 << 30, "B", nil
		default:
			return 50 << 30, 500 << 30, "A", nil
		}
	}
	base := t.TempDir()
	status := storageStatusFor([]string{filepath.Join(base, "data"), filepath.Join(base, "output"), filepath.Join(base, "small"), filepath.Join(base, "missing"), " "}, usage)
	if len(status.Volumes) != 2 {
		t.Fatalf("volumes = %+v, want one entry per disk", status.Volumes)
	}
	if !status.Low || status.Volumes[0].Low || !status.Volumes[1].Low {
		t.Fatalf("low flags = %+v", status)
	}
	if status.LowSpaceBytes != lowDiskSpaceBytes {
		t.Fatalf("threshold = %d", status.LowSpaceBytes)
	}

	svc, _ := newLibraryTestService(t)
	real, err := svc.StorageStatus()
	if err != nil {
		t.Fatal(err)
	}
	if len(real.Volumes) == 0 || real.Volumes[0].TotalBytes == 0 {
		t.Fatalf("StorageStatus() = %+v, want the test disk", real)
	}
}

func TestStorageStatusFindsTheDiskOfFoldersNotCreatedYet(t *testing.T) {
	base := t.TempDir()
	if got := closestExistingDir(filepath.Join(base, "not", "made", "yet")); got != base {
		t.Fatalf("closestExistingDir(missing) = %q, want %q", got, base)
	}
	file := filepath.Join(base, "state.json")
	if err := os.WriteFile(file, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := closestExistingDir(filepath.Join(file, "child")); got != base {
		t.Fatalf("closestExistingDir(under a file) = %q, want %q", got, base)
	}

	// macOS and Linux create the data and output folders on first write.
	status := storageStatusFor([]string{filepath.Join(base, "Image Studio"), filepath.Join(base, "Pictures", "Image Studio")}, diskUsageOfClosestDir)
	if len(status.Volumes) != 1 || status.Volumes[0].TotalBytes == 0 {
		t.Fatalf("status = %+v, want the temp folder's disk once", status)
	}
	if want := filepath.Join(base, "Image Studio"); status.Volumes[0].Path != want {
		t.Fatalf("path = %q, want the configured folder %q", status.Volumes[0].Path, want)
	}
}
