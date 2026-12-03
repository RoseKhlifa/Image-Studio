package updater

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

type mirrorMode int

const (
	modeGood mirrorMode = iota
	modeDropHalf
	modeIgnoreRange
	modeCorrupt
	modeStall
	modeWrongLength
)

type mirror struct {
	payload []byte
	mode    mirrorMode

	mu     sync.Mutex
	ranges []string
}

func (m *mirror) requests() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.ranges...)
}

func (m *mirror) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	m.mu.Lock()
	m.ranges = append(m.ranges, r.Header.Get("Range"))
	m.mu.Unlock()

	body := m.payload
	if m.mode == modeCorrupt {
		body = bytes.Repeat([]byte{'x'}, len(m.payload))
	}
	start := 0
	if rg := r.Header.Get("Range"); rg != "" && m.mode != modeIgnoreRange {
		value := strings.TrimSuffix(strings.TrimPrefix(rg, "bytes="), "-")
		n, err := strconv.Atoi(value)
		if err != nil || n > len(body) {
			w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
			return
		}
		start = n
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, len(body)-1, len(body)))
		w.Header().Set("Content-Length", strconv.Itoa(len(body)-start))
		w.WriteHeader(http.StatusPartialContent)
	} else {
		length := len(body)
		if m.mode == modeWrongLength {
			length++
			body = append(append([]byte(nil), body...), 'z')
		}
		w.Header().Set("Content-Length", strconv.Itoa(length))
		w.WriteHeader(http.StatusOK)
	}
	rest := body[start:]
	switch m.mode {
	case modeDropHalf:
		w.Write(rest[:len(rest)/2])
		w.(http.Flusher).Flush()
		panic(http.ErrAbortHandler)
	case modeStall:
		w.Write(rest[:len(rest)/4])
		w.(http.Flusher).Flush()
		<-r.Context().Done()
		return
	}
	w.Write(rest)
}

func payloadFor(size int) ([]byte, string) {
	data := make([]byte, size)
	for i := range data {
		data[i] = byte(i*7 + i/251)
	}
	sum := sha256.Sum256(data)
	return data, hex.EncodeToString(sum[:])
}

func startMirrors(t *testing.T, payload []byte, modes ...mirrorMode) ([]*mirror, []string) {
	t.Helper()
	var mirrors []*mirror
	var urls []string
	for _, mode := range modes {
		m := &mirror{payload: payload, mode: mode}
		srv := httptest.NewServer(m)
		t.Cleanup(srv.Close)
		mirrors = append(mirrors, m)
		urls = append(urls, srv.URL+"/asset.bin")
	}
	return mirrors, urls
}

func TestDownloadSucceeds(t *testing.T) {
	payload, sum := payloadFor(300_000)
	_, urls := startMirrors(t, payload, modeGood)
	dest := filepath.Join(t.TempDir(), "asset.bin")
	var last DownloadProgress
	d := &Downloader{OnProgress: func(p DownloadProgress) { last = p }}
	if err := d.Download(context.Background(), DownloadRequest{URLs: urls, Size: int64(len(payload)), SHA256: sum, Dest: dest}); err != nil {
		t.Fatal(err)
	}
	assertFile(t, dest, payload)
	if last.Received != int64(len(payload)) || last.Total != int64(len(payload)) {
		t.Fatalf("final progress %+v", last)
	}
	if _, err := os.Stat(dest + ".part"); !os.IsNotExist(err) {
		t.Fatal("the .part file must be gone after success")
	}
}

func TestDownloadResumesOnNextMirror(t *testing.T) {
	payload, sum := payloadFor(400_000)
	mirrors, urls := startMirrors(t, payload, modeDropHalf, modeGood)
	dest := filepath.Join(t.TempDir(), "asset.bin")
	d := &Downloader{}
	if err := d.Download(context.Background(), DownloadRequest{URLs: urls, Size: int64(len(payload)), SHA256: sum, Dest: dest}); err != nil {
		t.Fatal(err)
	}
	assertFile(t, dest, payload)
	got := mirrors[1].requests()
	if len(got) != 1 || !strings.HasPrefix(got[0], "bytes=") || got[0] == "bytes=0-" {
		t.Fatalf("second mirror should resume with a Range request, got %q", got)
	}
}

func TestDownloadResumesExistingPartFile(t *testing.T) {
	payload, sum := payloadFor(250_000)
	mirrors, urls := startMirrors(t, payload, modeGood)
	dest := filepath.Join(t.TempDir(), "asset.bin")
	if err := os.WriteFile(dest+".part", payload[:100_000], 0o644); err != nil {
		t.Fatal(err)
	}
	if err := (&Downloader{}).Download(context.Background(), DownloadRequest{URLs: urls, Size: int64(len(payload)), SHA256: sum, Dest: dest}); err != nil {
		t.Fatal(err)
	}
	assertFile(t, dest, payload)
	if got := mirrors[0].requests(); len(got) != 1 || got[0] != "bytes=100000-" {
		t.Fatalf("want a single resume request from byte 100000, got %q", got)
	}
}

func TestDownloadRestartsWhenRangeIgnored(t *testing.T) {
	payload, sum := payloadFor(120_000)
	_, urls := startMirrors(t, payload, modeIgnoreRange)
	dest := filepath.Join(t.TempDir(), "asset.bin")
	if err := os.WriteFile(dest+".part", payload[:50_000], 0o644); err != nil {
		t.Fatal(err)
	}
	if err := (&Downloader{}).Download(context.Background(), DownloadRequest{URLs: urls, Size: int64(len(payload)), SHA256: sum, Dest: dest}); err != nil {
		t.Fatal(err)
	}
	assertFile(t, dest, payload)
}

func TestDownloadChecksumFallback(t *testing.T) {
	payload, sum := payloadFor(90_000)
	_, urls := startMirrors(t, payload, modeCorrupt, modeGood)
	dest := filepath.Join(t.TempDir(), "asset.bin")
	if err := (&Downloader{}).Download(context.Background(), DownloadRequest{URLs: urls, Size: int64(len(payload)), SHA256: sum, Dest: dest}); err != nil {
		t.Fatal(err)
	}
	assertFile(t, dest, payload)
}

func TestDownloadChecksumFailure(t *testing.T) {
	payload, sum := payloadFor(90_000)
	_, urls := startMirrors(t, payload, modeCorrupt, modeCorrupt)
	dest := filepath.Join(t.TempDir(), "asset.bin")
	err := (&Downloader{}).Download(context.Background(), DownloadRequest{URLs: urls, Size: int64(len(payload)), SHA256: sum, Dest: dest})
	if !errors.Is(err, ErrChecksumMismatch) {
		t.Fatalf("want ErrChecksumMismatch, got %v", err)
	}
	if _, statErr := os.Stat(dest); !os.IsNotExist(statErr) {
		t.Fatal("a corrupt download must never reach the destination path")
	}
	if _, statErr := os.Stat(dest + ".part"); !os.IsNotExist(statErr) {
		t.Fatal("a failed download must not leave an empty .part file behind")
	}
}

func TestDownloadStallSwitchesMirror(t *testing.T) {
	payload, sum := payloadFor(200_000)
	_, urls := startMirrors(t, payload, modeStall, modeGood)
	dest := filepath.Join(t.TempDir(), "asset.bin")
	d := &Downloader{StallTimeout: 300 * time.Millisecond}
	start := time.Now()
	if err := d.Download(context.Background(), DownloadRequest{URLs: urls, Size: int64(len(payload)), SHA256: sum, Dest: dest}); err != nil {
		t.Fatal(err)
	}
	assertFile(t, dest, payload)
	if elapsed := time.Since(start); elapsed > 10*time.Second {
		t.Fatalf("stalled mirror was not abandoned quickly: %s", elapsed)
	}
}

func TestDownloadRejectsWrongLength(t *testing.T) {
	payload, sum := payloadFor(10_000)
	_, urls := startMirrors(t, payload, modeWrongLength, modeGood)
	dest := filepath.Join(t.TempDir(), "asset.bin")
	if err := (&Downloader{}).Download(context.Background(), DownloadRequest{URLs: urls, Size: int64(len(payload)), SHA256: sum, Dest: dest}); err != nil {
		t.Fatal(err)
	}
	assertFile(t, dest, payload)
}

func TestDownloadSkipsVerifiedDestination(t *testing.T) {
	payload, sum := payloadFor(5_000)
	mirrors, urls := startMirrors(t, payload, modeGood)
	dest := filepath.Join(t.TempDir(), "asset.bin")
	if err := os.WriteFile(dest, payload, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := (&Downloader{}).Download(context.Background(), DownloadRequest{URLs: urls, Size: int64(len(payload)), SHA256: sum, Dest: dest}); err != nil {
		t.Fatal(err)
	}
	if len(mirrors[0].requests()) != 0 {
		t.Fatal("an already verified file must not be downloaded again")
	}
}

func TestDownloadHonoursCancellation(t *testing.T) {
	payload, sum := payloadFor(200_000)
	_, urls := startMirrors(t, payload, modeStall)
	dest := filepath.Join(t.TempDir(), "asset.bin")
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	err := (&Downloader{StallTimeout: time.Minute}).Download(ctx, DownloadRequest{URLs: urls, Size: int64(len(payload)), SHA256: sum, Dest: dest})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("want context.DeadlineExceeded, got %v", err)
	}
}

func TestParseContentRange(t *testing.T) {
	start, total, err := parseContentRange("bytes 100-199/1000")
	if err != nil || start != 100 || total != 1000 {
		t.Fatalf("got %d %d %v", start, total, err)
	}
	start, total, err = parseContentRange("bytes 5-9/*")
	if err != nil || start != 5 || total != -1 {
		t.Fatalf("got %d %d %v", start, total, err)
	}
	for _, bad := range []string{"", "items 1-2/3", "bytes 1-2", "bytes x-2/3", "bytes 1-2/y"} {
		if _, _, err := parseContentRange(bad); err == nil {
			t.Fatalf("parseContentRange(%q) succeeded", bad)
		}
	}
}

func assertFile(t *testing.T, path string, want []byte) {
	t.Helper()
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("%s: content mismatch (%d bytes, want %d)", path, len(got), len(want))
	}
}
