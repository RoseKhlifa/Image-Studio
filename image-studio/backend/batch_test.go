package backend

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func TestSaveBatchOutputExclusive(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	svc := NewService()
	root, err := svc.GetOutputDir()
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(imagesSubdir(root), secureDirMode); err != nil {
		t.Fatal(err)
	}
	var pngBytes bytes.Buffer
	if err = png.Encode(&pngBytes, image.NewRGBA(image.Rect(0, 0, 4, 2))); err != nil {
		t.Fatal(err)
	}
	managed := filepath.Join(imagesSubdir(root), "output.png")
	if err = os.WriteFile(managed, pngBytes.Bytes(), secureFileMode); err != nil {
		t.Fatal(err)
	}
	out := t.TempDir()
	src := filepath.Join(out, "肖像.jpg")
	if _, err = svc.SaveBatchOutput(managed, src, "", ""); err != nil {
		t.Fatal(err)
	}
	const workers = 12
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range workers {
		wg.Go(func() {
			<-start
			_, err := svc.SaveBatchOutput(managed, filepath.Join(out, fmt.Sprint(i), "肖像.jpg"), out, "")
			if err != nil {
				t.Error(err)
			}
		})
	}
	close(start)
	wg.Wait()
	for i := 1; i <= workers+1; i++ {
		name := "肖像.png"
		if i > 1 {
			name = fmt.Sprintf("肖像-%d.png", i)
		}
		data, err := os.ReadFile(filepath.Join(out, name))
		if err != nil || !bytes.Equal(data, pngBytes.Bytes()) {
			t.Fatalf("%s: invalid output: %v", name, err)
		}
	}
	for _, char := range "/\\:*?\"<>|\x00\n" {
		if _, err := svc.SaveBatchOutput(managed, src, out, "bad"+string(char)); err == nil {
			t.Errorf("accepted %q", char)
		}
	}
	if _, err := svc.SaveBatchOutput(filepath.Join(out, "肖像.png"), src, out, "bad-"); err == nil {
		t.Error("accepted unmanaged result")
	}
}

func TestBatchScanHeadersAndPreviewReuse(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	svc := NewService()
	dir := t.TempDir()
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 24, 12))); err != nil {
		t.Fatal(err)
	}
	for i := range 10 {
		if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("%d.PNG", i)), data.Bytes(), secureFileMode); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "fake.jpg"), []byte("not an image"), secureFileMode); err != nil {
		t.Fatal(err)
	}
	scan := func() []BatchInputImage {
		result, err := svc.ListBatchInputImages(dir)
		if err != nil || len(result.Images) != 10 {
			t.Fatalf("scan: %d, %v", len(result.Images), err)
		}
		return result.Images
	}
	images := scan()
	if len(svc.mediaAssets) != 0 || images[0].Width != 24 || images[0].Height != 12 {
		t.Fatal("expected header-only scan")
	}
	svc.batchPreviews(images, true)
	if len(svc.mediaAssets) != 6 || images[6].PreviewURL != "" {
		t.Fatal("expected only first six previews")
	}
	before, _ := svc.mediaAssetSnapshot(mediaIDForPath(images[0].Path))
	refreshed := scan()
	after, _ := svc.mediaAssetSnapshot(mediaIDForPath(images[0].Path))
	if refreshed[0].PreviewURL == "" || before.PreviewPath != after.PreviewPath || len(svc.mediaAssets) != 6 {
		t.Fatal("refresh should reuse thumbnails")
	}
}
