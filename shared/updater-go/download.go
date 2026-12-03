package updater

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// DownloadRequest describes one release asset to fetch and verify.
type DownloadRequest struct {
	// URLs are tried in order; a broken or stalled mirror hands over to the
	// next one, resuming from the bytes already on disk.
	URLs   []string
	Size   int64
	SHA256 string
	// Dest is the final path. Partial data is kept in Dest + ".part" so an
	// interrupted download resumes on the next attempt.
	Dest string
}

// DownloadProgress is reported while bytes arrive.
type DownloadProgress struct {
	Received int64
	Total    int64
	URL      string
}

// Downloader fetches release assets with mirror failover and resume.
type Downloader struct {
	Client    *http.Client
	UserAgent string
	// StallTimeout aborts a mirror that sends no data for this long.
	StallTimeout time.Duration
	// MaxAttempts bounds the total number of requests; default 2 per URL.
	MaxAttempts int
	// OnProgress is called at most every ProgressInterval and once at the end.
	OnProgress       func(DownloadProgress)
	ProgressInterval time.Duration
}

// ErrChecksumMismatch means a complete download did not match its SHA-256.
var ErrChecksumMismatch = errors.New("下载的文件校验失败")

// Download fetches req.URLs into req.Dest and verifies size and SHA-256.
func (d *Downloader) Download(ctx context.Context, req DownloadRequest) error {
	if len(req.URLs) == 0 {
		return errors.New("no download URLs")
	}
	if req.Size <= 0 || !sha256Pattern.MatchString(req.SHA256) {
		return errors.New("download request needs a size and a lowercase sha256")
	}
	reporter := &progressReporter{fn: d.OnProgress, interval: d.ProgressInterval}
	if ok, _ := fileMatches(req.Dest, req.Size, req.SHA256); ok {
		reporter.report(DownloadProgress{Received: req.Size, Total: req.Size}, true)
		return nil
	}
	_ = os.Remove(req.Dest)

	partPath := req.Dest + ".part"
	file, err := os.OpenFile(partPath, os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	offset := info.Size()
	if offset > req.Size {
		if err := file.Truncate(0); err != nil {
			return err
		}
		offset = 0
	}

	maxAttempts := d.MaxAttempts
	if maxAttempts <= 0 {
		maxAttempts = 2 * len(req.URLs)
	}
	var errs []string
	checksumFailures := 0
	for attempt := 0; attempt < maxAttempts; attempt++ {
		if attempt > 0 {
			if err := sleepContext(ctx, backoff(attempt)); err != nil {
				return err
			}
		}
		url := req.URLs[attempt%len(req.URLs)]
		if offset < req.Size {
			var fetchErr error
			offset, fetchErr = d.fetchFrom(ctx, url, file, offset, req.Size, reporter)
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if fetchErr != nil {
				errs = append(errs, fmt.Sprintf("%s: %v", url, fetchErr))
				continue
			}
		}
		if err := file.Sync(); err != nil {
			return err
		}
		ok, err := fileMatches(partPath, req.Size, req.SHA256)
		if err != nil {
			return err
		}
		if !ok {
			checksumFailures++
			errs = append(errs, fmt.Sprintf("%s: %v", url, ErrChecksumMismatch))
			if err := file.Truncate(0); err != nil {
				return err
			}
			offset = 0
			if checksumFailures >= len(req.URLs) {
				// The part file is empty now and has nothing to resume from.
				_ = file.Close()
				_ = os.Remove(partPath)
				return fmt.Errorf("%w（%s）", ErrChecksumMismatch, strings.Join(errs, "；"))
			}
			continue
		}
		if err := file.Close(); err != nil {
			return err
		}
		if err := os.Rename(partPath, req.Dest); err != nil {
			return err
		}
		reporter.report(DownloadProgress{Received: req.Size, Total: req.Size, URL: url}, true)
		return nil
	}
	return fmt.Errorf("下载更新失败（%s）", strings.Join(errs, "；"))
}

// fetchFrom appends bytes from url to file starting at offset and returns the
// new offset. A returned error leaves the partial data in place for resume.
func (d *Downloader) fetchFrom(ctx context.Context, url string, file *os.File, offset, size int64, reporter *progressReporter) (int64, error) {
	reqCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	stall := d.StallTimeout
	if stall <= 0 {
		stall = 30 * time.Second
	}
	var stalled atomic.Bool
	watchdog := time.AfterFunc(stall, func() {
		stalled.Store(true)
		cancel()
	})
	defer watchdog.Stop()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, url, nil)
	if err != nil {
		return offset, err
	}
	if d.UserAgent != "" {
		req.Header.Set("User-Agent", d.UserAgent)
	}
	// Ask for the raw bytes; transparent gzip would break ranges and sizes.
	req.Header.Set("Accept-Encoding", "identity")
	if offset > 0 {
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-", offset))
	}
	client := d.Client
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		if stalled.Load() {
			return offset, errors.New("连接超时")
		}
		return offset, err
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusPartialContent:
		start, total, err := parseContentRange(resp.Header.Get("Content-Range"))
		if err != nil {
			return offset, err
		}
		if start != offset {
			return offset, fmt.Errorf("server resumed at byte %d, want %d", start, offset)
		}
		if total >= 0 && total != size {
			return offset, fmt.Errorf("server file size %d, want %d", total, size)
		}
	case http.StatusOK:
		if resp.ContentLength >= 0 && resp.ContentLength != size {
			return offset, fmt.Errorf("server file size %d, want %d", resp.ContentLength, size)
		}
		if offset > 0 {
			// The server ignored the Range header; start over.
			if err := file.Truncate(0); err != nil {
				return offset, err
			}
			offset = 0
		}
	case http.StatusRequestedRangeNotSatisfiable:
		if offset == size {
			return offset, nil
		}
		if err := file.Truncate(0); err != nil {
			return offset, err
		}
		return 0, fmt.Errorf("server rejected resume at byte %d", offset)
	default:
		return offset, fmt.Errorf("HTTP %s", resp.Status)
	}

	if _, err := file.Seek(offset, io.SeekStart); err != nil {
		return offset, err
	}
	buf := make([]byte, 64<<10)
	for offset < size {
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if offset+int64(n) > size {
				return offset, errors.New("server sent more data than expected")
			}
			if _, err := file.Write(buf[:n]); err != nil {
				return offset, err
			}
			offset += int64(n)
			watchdog.Reset(stall)
			reporter.report(DownloadProgress{Received: offset, Total: size, URL: url}, false)
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			if stalled.Load() {
				return offset, errors.New("连接长时间没有数据")
			}
			return offset, readErr
		}
	}
	if offset < size {
		return offset, fmt.Errorf("connection closed after %d of %d bytes", offset, size)
	}
	return offset, nil
}

// progressReporter throttles progress callbacks for one download.
type progressReporter struct {
	fn       func(DownloadProgress)
	interval time.Duration
	last     time.Time
}

func (r *progressReporter) report(p DownloadProgress, final bool) {
	if r == nil || r.fn == nil {
		return
	}
	interval := r.interval
	if interval <= 0 {
		interval = 100 * time.Millisecond
	}
	now := time.Now()
	if !final && now.Sub(r.last) < interval {
		return
	}
	r.last = now
	r.fn(p)
}

// parseContentRange parses "bytes start-end/total"; total is -1 for "*".
func parseContentRange(value string) (start, total int64, err error) {
	value = strings.TrimSpace(value)
	if !strings.HasPrefix(value, "bytes ") {
		return 0, 0, fmt.Errorf("invalid Content-Range %q", value)
	}
	spec := strings.TrimPrefix(value, "bytes ")
	rangePart, totalPart, ok := strings.Cut(spec, "/")
	if !ok {
		return 0, 0, fmt.Errorf("invalid Content-Range %q", value)
	}
	startPart, _, ok := strings.Cut(rangePart, "-")
	if !ok {
		return 0, 0, fmt.Errorf("invalid Content-Range %q", value)
	}
	start, err = strconv.ParseInt(startPart, 10, 64)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid Content-Range %q", value)
	}
	if totalPart == "*" {
		return start, -1, nil
	}
	total, err = strconv.ParseInt(totalPart, 10, 64)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid Content-Range %q", value)
	}
	return start, total, nil
}

// fileMatches reports whether path has exactly size bytes hashing to sum.
func fileMatches(path string, size int64, sum string) (bool, error) {
	info, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, err
	}
	if info.Size() != size {
		return false, nil
	}
	got, err := HashFile(path)
	if err != nil {
		return false, err
	}
	return got == sum, nil
}

// HashFile returns the lowercase hex SHA-256 of a file.
func HashFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func backoff(attempt int) time.Duration {
	d := time.Duration(attempt) * 500 * time.Millisecond
	if d > 3*time.Second {
		d = 3 * time.Second
	}
	return d
}

func sleepContext(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}
