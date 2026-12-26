package backend

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"

	"image-studio/backend/library"

	"github.com/yuanhua/image-gptcodex/pkg/client"
	compat "image-studio/shared/compat"
)

// libraryMetaWebImportedAt records when the history that older versions kept
// in the webview's IndexedDB was copied into the library.
const libraryMetaWebImportedAt = "web_imported_at"

// LibraryStatus tells the frontend where history lives and whether the
// one-time import from the webview's storage has run.
type LibraryStatus struct {
	Path          string `json:"path"`
	HistoryCount  int    `json:"historyCount"`
	SettingsCount int    `json:"settingsCount"`
	WebImportedAt int64  `json:"webImportedAt"`
}

// libraryStore opens the library on first use. A failed open is retried on
// the next call.
func (s *Service) libraryStore() (*library.Store, error) {
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	if s.library != nil {
		return s.library, nil
	}
	root, err := platformStableDataRoot()
	if err != nil {
		return nil, err
	}
	store, err := library.Open(library.Path(root))
	if err != nil {
		return nil, err
	}
	s.library = store
	return store, nil
}

func (s *Service) closeLibrary() {
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	if s.library != nil {
		_ = s.library.Close()
		s.library = nil
	}
}

func (s *Service) LibraryStatus() (LibraryStatus, error) {
	store, err := s.libraryStore()
	if err != nil {
		return LibraryStatus{}, err
	}
	ctx := context.Background()
	status := LibraryStatus{Path: store.Path()}
	if status.HistoryCount, err = store.CountHistory(ctx); err != nil {
		return LibraryStatus{}, err
	}
	settings, err := store.Settings(ctx)
	if err != nil {
		return LibraryStatus{}, err
	}
	status.SettingsCount = len(settings)
	if value, ok, err := store.Meta(ctx, libraryMetaWebImportedAt); err != nil {
		return LibraryStatus{}, err
	} else if ok {
		status.WebImportedAt, _ = strconv.ParseInt(value, 10, 64)
	}
	return status, nil
}

// LibraryMarkWebImported records that the webview's history has been copied
// into the library, so the frontend stops looking there.
func (s *Service) LibraryMarkWebImported() error {
	store, err := s.libraryStore()
	if err != nil {
		return err
	}
	return store.SetMeta(context.Background(), libraryMetaWebImportedAt, strconv.FormatInt(time.Now().UnixMilli(), 10))
}

func (s *Service) LibraryHistoryPage(cursor *library.HistoryCursor, limit int) (library.HistoryPage, error) {
	store, err := s.libraryStore()
	if err != nil {
		return library.HistoryPage{}, err
	}
	return store.HistoryPage(context.Background(), cursor, limit)
}

func (s *Service) LibraryHistoryAll(limit int) ([]json.RawMessage, error) {
	store, err := s.libraryStore()
	if err != nil {
		return nil, err
	}
	return store.AllHistory(context.Background(), limit)
}

// LibraryHistoryPut saves history items. An item that carries its image as
// base64 (results made by the in-webview kernel) gets that image written to
// the images folder, and the stored item points at the file instead.
func (s *Service) LibraryHistoryPut(items []json.RawMessage) error {
	store, err := s.libraryStore()
	if err != nil {
		return err
	}
	ctx := context.Background()
	records := make([]library.HistoryRecord, 0, len(items))
	for _, raw := range items {
		record, err := library.ParseHistoryDoc(s.prepareHistoryDoc(ctx, store, raw))
		if err != nil {
			// Items without an id or creation time cannot be paged or deleted.
			continue
		}
		records = append(records, record)
	}
	return store.PutHistory(ctx, records)
}

func (s *Service) LibraryHistoryMissing(ids []string) ([]string, error) {
	store, err := s.libraryStore()
	if err != nil {
		return nil, err
	}
	return store.MissingHistory(context.Background(), ids)
}

// LibraryHistoryStarred 返回加过星的记录，新的在前。筛选在数据库里做，所以界面上
// 还没翻到的旧记录也找得到。limit 为正时只取最新的那些。
func (s *Service) LibraryHistoryStarred(limit int) ([]json.RawMessage, error) {
	store, err := s.libraryStore()
	if err != nil {
		return nil, err
	}
	return store.StarredHistory(context.Background(), limit)
}

// LibraryHistoryBySavedPath 找出图文件正好是这个路径的那条记录，用来顺着源图往上
// 找修改链。没有这条记录时返回 nil。
func (s *Service) LibraryHistoryBySavedPath(path string) (json.RawMessage, error) {
	store, err := s.libraryStore()
	if err != nil {
		return nil, err
	}
	doc, ok, err := store.HistoryBySavedPath(context.Background(), path)
	if err != nil || !ok {
		return nil, err
	}
	return doc, nil
}

func (s *Service) LibraryHistoryDelete(ids []string) error {
	store, err := s.libraryStore()
	if err != nil {
		return err
	}
	return store.DeleteHistory(context.Background(), ids)
}

func (s *Service) LibraryHistoryDeleteBefore(cutoff int64) ([]string, error) {
	store, err := s.libraryStore()
	if err != nil {
		return nil, err
	}
	return store.DeleteHistoryBefore(context.Background(), cutoff)
}

func (s *Service) LibraryHistoryClear() ([]string, error) {
	store, err := s.libraryStore()
	if err != nil {
		return nil, err
	}
	return store.ClearHistory(context.Background())
}

func (s *Service) LibrarySettings() (map[string]string, error) {
	store, err := s.libraryStore()
	if err != nil {
		return nil, err
	}
	return store.Settings(context.Background())
}

func (s *Service) LibrarySettingsUpdate(set map[string]string, remove []string) error {
	store, err := s.libraryStore()
	if err != nil {
		return err
	}
	return store.UpdateSettings(context.Background(), set, remove)
}

// LibraryRunsPut saves upstream runs for the statistics panel. Runs without
// an id or a start time are skipped.
func (s *Service) LibraryRunsPut(runs []json.RawMessage) error {
	store, err := s.libraryStore()
	if err != nil {
		return err
	}
	records := make([]library.RunRecord, 0, len(runs))
	for _, raw := range runs {
		record, err := library.ParseRunDoc(raw)
		if err != nil {
			continue
		}
		records = append(records, record)
	}
	return store.PutRuns(context.Background(), records)
}

// LibraryRunsSince returns the runs that started at or after since (Unix ms),
// newest first; a positive limit keeps only the newest ones.
func (s *Service) LibraryRunsSince(since int64, limit int) ([]json.RawMessage, error) {
	store, err := s.libraryStore()
	if err != nil {
		return nil, err
	}
	return store.RunsSince(context.Background(), since, limit)
}

func (s *Service) LibraryRunsDeleteBefore(cutoff int64) (int, error) {
	store, err := s.libraryStore()
	if err != nil {
		return 0, err
	}
	return store.DeleteRunsBefore(context.Background(), cutoff)
}

func (s *Service) LibraryRunsClear() (int, error) {
	store, err := s.libraryStore()
	if err != nil {
		return 0, err
	}
	return store.ClearRuns(context.Background())
}

// prepareHistoryDoc turns an item from the frontend into what the library
// stores. It never drops the image: when the image cannot be written to a
// file, the base64 copy stays in the item.
func (s *Service) prepareHistoryDoc(ctx context.Context, store *library.Store, raw json.RawMessage) json.RawMessage {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil || fields == nil {
		return raw
	}
	changed := false
	drop := func(keys ...string) {
		for _, key := range keys {
			if _, ok := fields[key]; ok {
				delete(fields, key)
				changed = true
			}
		}
	}
	// Blobs do not survive JSON, and these URLs only live as long as this run.
	drop("imageBlob", "previewBlob")
	encode := func() json.RawMessage {
		if !changed {
			return raw
		}
		out, err := json.Marshal(fields)
		if err != nil {
			return raw
		}
		return out
	}

	imageB64 := jsonString(fields["imageB64"])
	if usableImagePath(jsonString(fields["savedPath"])) {
		drop("imageB64")
		return encode()
	}
	// The same item saved again later (for example with refreshed preview
	// URLs) still points at its in-memory copy. Keep the file written the
	// first time instead of writing a second one.
	if id := strings.TrimSpace(jsonString(fields["id"])); id != "" {
		if prev, ok, err := store.GetHistory(ctx, id); err == nil && ok {
			var prevFields map[string]json.RawMessage
			if json.Unmarshal(prev, &prevFields) == nil && usableImagePath(jsonString(prevFields["savedPath"])) {
				fields["savedPath"] = prevFields["savedPath"]
				if thumb, ok := prevFields["thumbPath"]; ok {
					fields["thumbPath"] = thumb
				} else {
					delete(fields, "thumbPath")
				}
				changed = true
				drop("imageB64", "imageId", "previewUrl", "fullUrl")
				return encode()
			}
		}
	}
	if imageB64 == "" {
		return encode()
	}
	savedPath, thumbPath, err := s.writeHistoryImage(fields, imageB64)
	if err != nil {
		return encode()
	}
	fields["savedPath"], _ = json.Marshal(savedPath)
	if thumbPath != "" {
		fields["thumbPath"], _ = json.Marshal(thumbPath)
	} else {
		delete(fields, "thumbPath")
	}
	changed = true
	drop("imageB64", "imageId", "previewUrl", "fullUrl")
	return encode()
}

// writeHistoryImage writes a history item's base64 image into the images
// folder of the output directory, named like a locally generated result, and
// makes its AVIF thumbnail.
func (s *Service) writeHistoryImage(fields map[string]json.RawMessage, imageB64 string) (savedPath, thumbPath string, err error) {
	data, err := decodeImageBase64(imageB64)
	if err != nil {
		return "", "", err
	}
	root, err := s.resolvedOutputDir()
	if err != nil {
		return "", "", err
	}
	dir := imagesSubdir(root)
	if err := os.MkdirAll(dir, secureDirMode); err != nil {
		return "", "", err
	}
	mode := client.ModeGenerate
	if jsonString(fields["mode"]) == string(client.ModeEdit) {
		mode = client.ModeEdit
	}
	created := time.Now()
	if ms := jsonInt64(fields["createdAt"]); ms > 0 {
		created = time.UnixMilli(ms)
	}
	timestamp := created.Format("20060102-150405")
	if suffix := idSuffix(jsonString(fields["id"])); suffix != "" {
		timestamp += "-" + suffix
	}
	format := strings.TrimPrefix(guessExt("image."+jsonString(fields["outputFormat"]), data), ".")
	name := buildImageName(mode, jsonString(fields["prompt"]), timestamp, format)
	full, err := writeNewFile(filepath.Join(dir, name), data)
	if err != nil {
		return "", "", err
	}
	thumb := filepath.Join(thumbsSubdir(root), strings.TrimSuffix(filepath.Base(full), filepath.Ext(full))+".avif")
	if _, _, thumbErr := createAVIFThumbnail(full, thumb, mediaThumbMaxEdge); thumbErr != nil {
		// SVG and other formats Go cannot decode are previewed from the file itself.
		_ = os.Remove(thumb)
		thumb = ""
	} else if abs, absErr := filepath.Abs(thumb); absErr == nil {
		thumb = abs
	}
	return full, thumb, nil
}

// writeNewFile writes data next to path without replacing an existing file:
// when the name is taken it tries "-2", "-3" and so on.
func writeNewFile(path string, data []byte) (string, error) {
	ext := filepath.Ext(path)
	stem := strings.TrimSuffix(path, ext)
	for attempt := 1; attempt < 10_000; attempt++ {
		candidate := path
		if attempt > 1 {
			candidate = fmt.Sprintf("%s-%d%s", stem, attempt, ext)
		}
		file, err := os.OpenFile(candidate, os.O_WRONLY|os.O_CREATE|os.O_EXCL, secureFileMode)
		if errors.Is(err, os.ErrExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		if _, err := file.Write(data); err != nil {
			_ = file.Close()
			_ = os.Remove(candidate)
			return "", err
		}
		if err := file.Close(); err != nil {
			_ = os.Remove(candidate)
			return "", err
		}
		return filepath.Abs(candidate)
	}
	return "", fmt.Errorf("no free file name for %s", filepath.Base(path))
}

func decodeImageBase64(value string) ([]byte, error) {
	value = strings.TrimSpace(value)
	if strings.HasPrefix(value, "data:") {
		if comma := strings.Index(value, ","); comma >= 0 {
			value = value[comma+1:]
		}
	}
	value = strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return -1
		}
		return r
	}, value)
	if value == "" {
		return nil, errors.New("empty image data")
	}
	var lastErr error
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		data, err := enc.DecodeString(value)
		if err == nil && len(data) > 0 {
			return data, nil
		}
		lastErr = err
	}
	return nil, fmt.Errorf("decode image: %w", lastErr)
}

// usableImagePath reports whether p is an image file on disk, as opposed to
// an in-memory reference (memory://...) or a file that has since gone.
func usableImagePath(p string) bool {
	p = strings.TrimSpace(p)
	if p == "" || strings.HasPrefix(p, "memory://") || !filepath.IsAbs(p) {
		return false
	}
	info, err := os.Stat(p)
	return err == nil && info.Mode().IsRegular()
}

func idSuffix(id string) string {
	var b strings.Builder
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			if b.Len() == 6 {
				break
			}
		}
	}
	return b.String()
}

func jsonString(raw json.RawMessage) string {
	var value string
	if len(raw) == 0 || json.Unmarshal(raw, &value) != nil {
		return ""
	}
	return value
}

func jsonInt64(raw json.RawMessage) int64 {
	var value float64
	if len(raw) == 0 || json.Unmarshal(raw, &value) != nil {
		return 0
	}
	return int64(value)
}

// compatHistoryFromLibrary returns the library's history in the shape the
// compatibility file uses. It reports false until the webview's history has
// been imported, so the file is never rewritten from a library that is still
// empty.
func (s *Service) compatHistoryFromLibrary() ([]compat.HistoryItem, bool) {
	store, err := s.libraryStore()
	if err != nil {
		return nil, false
	}
	ctx := context.Background()
	if _, ok, err := store.Meta(ctx, libraryMetaWebImportedAt); err != nil || !ok {
		return nil, false
	}
	docs, err := store.AllHistory(ctx, 0)
	if err != nil {
		return nil, false
	}
	items := make([]compat.HistoryItem, 0, len(docs))
	for _, doc := range docs {
		var item compat.HistoryItem
		if json.Unmarshal(doc, &item) == nil && item.ID != "" {
			items = append(items, item)
		}
	}
	return items, true
}
