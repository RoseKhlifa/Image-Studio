package library

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
)

func openTestStore(t *testing.T) *Store {
	t.Helper()
	// A space in the path matches the default "Image Studio" data folder.
	store, err := Open(filepath.Join(t.TempDir(), "Image Studio", DirName, FileName))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return store
}

func record(t *testing.T, id string, createdAt int64) HistoryRecord {
	t.Helper()
	doc := fmt.Sprintf(`{"id":%q,"createdAt":%d,"prompt":"Prompt %s","mode":"generate","size":"1024x1024","quality":"high"}`, id, createdAt, id)
	rec, err := ParseHistoryDoc(json.RawMessage(doc))
	if err != nil {
		t.Fatal(err)
	}
	return rec
}

func docID(t *testing.T, doc json.RawMessage) string {
	t.Helper()
	var head struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(doc, &head); err != nil {
		t.Fatal(err)
	}
	return head.ID
}

func TestParseHistoryDocExtractsIndexedFields(t *testing.T) {
	rec, err := ParseHistoryDoc(json.RawMessage(` {"id":" a1 ","createdAt":1733312345678.4,"mode":"edit","prompt":"Red Cat","revisedPrompt":"A RED cat","extra":{"kept":true}} `))
	if err != nil {
		t.Fatal(err)
	}
	if rec.ID != "a1" || rec.CreatedAt != 1733312345678 || rec.Mode != "edit" {
		t.Fatalf("unexpected record %+v", rec)
	}
	if rec.SearchText != "red cat a red cat" {
		t.Fatalf("search text = %q", rec.SearchText)
	}
	if !strings.Contains(string(rec.Doc), `"extra":{"kept":true}`) {
		t.Fatalf("unknown fields must be kept, got %s", rec.Doc)
	}
}

func TestParseHistoryDocRejectsIncompleteItems(t *testing.T) {
	for _, doc := range []string{``, `[]`, `"x"`, `{"createdAt":1}`, `{"id":"","createdAt":1}`, `{"id":"a"}`, `{"id":"a","createdAt":0}`, `{"id":"a","createdAt":"1"}`, `{"id":1,"createdAt":1}`, `{"id":"a",`} {
		if _, err := ParseHistoryDoc(json.RawMessage(doc)); err == nil {
			t.Fatalf("ParseHistoryDoc(%s) accepted an incomplete item", doc)
		}
	}
	rec, err := ParseHistoryDoc(json.RawMessage(`{"id":"a","createdAt":5,"mode":"weird","prompt":42}`))
	if err != nil {
		t.Fatal(err)
	}
	if rec.Mode != "generate" || rec.SearchText != "" {
		t.Fatalf("unexpected fallback fields %+v", rec)
	}
}

func TestPagesWalkEveryItemAcrossTimestampTies(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	var records []HistoryRecord
	for i := 0; i < 650; i++ {
		// Three blocks of identical timestamps, like a fast batch run.
		records = append(records, record(t, fmt.Sprintf("image-%04d", i), int64(1000-i/220)))
	}
	if err := store.PutHistory(ctx, records); err != nil {
		t.Fatal(err)
	}
	var cursor *HistoryCursor
	seen := map[string]bool{}
	var order []string
	for pages := 0; ; pages++ {
		if pages > 100 {
			t.Fatal("paging did not terminate")
		}
		page, err := store.HistoryPage(ctx, cursor, 18)
		if err != nil {
			t.Fatal(err)
		}
		if len(page.Items) > 18 {
			t.Fatalf("page has %d items", len(page.Items))
		}
		for _, doc := range page.Items {
			id := docID(t, doc)
			if seen[id] {
				t.Fatalf("item %s returned twice", id)
			}
			seen[id] = true
			order = append(order, id)
		}
		if page.NextCursor == nil {
			break
		}
		cursor = page.NextCursor
	}
	if len(seen) != 650 {
		t.Fatalf("paged %d items, want 650", len(seen))
	}
	// Newest first, ties ordered by id descending.
	if order[0] != "image-0219" || order[len(order)-1] != "image-0440" {
		t.Fatalf("unexpected order: first %s last %s", order[0], order[len(order)-1])
	}
}

func TestExactPageHasNoNextCursor(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	if err := store.PutHistory(ctx, []HistoryRecord{record(t, "a", 1), record(t, "b", 2)}); err != nil {
		t.Fatal(err)
	}
	page, err := store.HistoryPage(ctx, nil, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 2 || page.NextCursor != nil {
		t.Fatalf("got %d items, cursor %+v", len(page.Items), page.NextCursor)
	}
	empty, err := store.HistoryPage(ctx, &HistoryCursor{CreatedAt: 1, ID: "a"}, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(empty.Items) != 0 || empty.NextCursor != nil {
		t.Fatalf("page after the oldest item = %+v", empty)
	}
}

func TestPutReplacesAndDeletesReportIDs(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	if err := store.PutHistory(ctx, []HistoryRecord{record(t, "old-1", 10), record(t, "old-2", 20), record(t, "new-1", 30)}); err != nil {
		t.Fatal(err)
	}
	updated, err := ParseHistoryDoc(json.RawMessage(`{"id":"new-1","createdAt":30,"prompt":"changed"}`))
	if err != nil {
		t.Fatal(err)
	}
	if err := store.PutHistory(ctx, []HistoryRecord{updated}); err != nil {
		t.Fatal(err)
	}
	doc, ok, err := store.GetHistory(ctx, "new-1")
	if err != nil || !ok || !strings.Contains(string(doc), `"changed"`) {
		t.Fatalf("GetHistory = %s, %v, %v", doc, ok, err)
	}
	if n, _ := store.CountHistory(ctx); n != 3 {
		t.Fatalf("count = %d, want 3", n)
	}

	removed, err := store.DeleteHistoryBefore(ctx, 25)
	if err != nil {
		t.Fatal(err)
	}
	sort.Strings(removed)
	if strings.Join(removed, ",") != "old-1,old-2" {
		t.Fatalf("DeleteHistoryBefore removed %v", removed)
	}
	missing, err := store.MissingHistory(ctx, []string{"old-1", "new-1", "never"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(missing, ",") != "old-1,never" {
		t.Fatalf("MissingHistory = %v", missing)
	}
	if err := store.DeleteHistory(ctx, []string{"new-1", "unknown"}); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := store.GetHistory(ctx, "new-1"); ok {
		t.Fatal("deleted item is still stored")
	}

	if err := store.PutHistory(ctx, []HistoryRecord{record(t, "x", 1), record(t, "y", 2)}); err != nil {
		t.Fatal(err)
	}
	cleared, err := store.ClearHistory(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(cleared) != 2 {
		t.Fatalf("ClearHistory returned %v", cleared)
	}
	all, err := store.AllHistory(ctx, 0)
	if err != nil || len(all) != 0 {
		t.Fatalf("history after clear = %d items, %v", len(all), err)
	}
}

func TestAllHistoryIsNewestFirstAndHonoursLimit(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	if err := store.PutHistory(ctx, []HistoryRecord{record(t, "a", 1), record(t, "c", 3), record(t, "b", 2)}); err != nil {
		t.Fatal(err)
	}
	all, err := store.AllHistory(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	got := []string{}
	for _, doc := range all {
		got = append(got, docID(t, doc))
	}
	if strings.Join(got, ",") != "c,b,a" {
		t.Fatalf("AllHistory order = %v", got)
	}
	limited, err := store.AllHistory(ctx, 2)
	if err != nil || len(limited) != 2 {
		t.Fatalf("AllHistory(2) = %d items, %v", len(limited), err)
	}
}

func TestSettingsAndMetaRoundTrip(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	if err := store.UpdateSettings(ctx, map[string]string{"gptcodex.theme": "dark", "gptcodex.fontScale": "1.1", " ": "ignored"}, nil); err != nil {
		t.Fatal(err)
	}
	if err := store.UpdateSettings(ctx, map[string]string{"gptcodex.theme": "light"}, []string{"gptcodex.fontScale", "missing"}); err != nil {
		t.Fatal(err)
	}
	settings, err := store.Settings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(settings) != 1 || settings["gptcodex.theme"] != "light" {
		t.Fatalf("settings = %v", settings)
	}
	if _, ok, err := store.Meta(ctx, "web_imported_at"); ok || err != nil {
		t.Fatalf("unset meta = %v, %v", ok, err)
	}
	if err := store.SetMeta(ctx, "web_imported_at", "123"); err != nil {
		t.Fatal(err)
	}
	if value, ok, err := store.Meta(ctx, "web_imported_at"); value != "123" || !ok || err != nil {
		t.Fatalf("meta = %q, %v, %v", value, ok, err)
	}
}

func TestDataSurvivesReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), DirName, FileName)
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := store.PutHistory(ctx, []HistoryRecord{record(t, "kept", 42)}); err != nil {
		t.Fatal(err)
	}
	if err := store.UpdateSettings(ctx, map[string]string{"k": "v"}, nil); err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if _, ok, err := reopened.GetHistory(ctx, "kept"); !ok || err != nil {
		t.Fatalf("history after reopen: %v, %v", ok, err)
	}
	settings, err := reopened.Settings(ctx)
	if err != nil || settings["k"] != "v" {
		t.Fatalf("settings after reopen = %v, %v", settings, err)
	}
	var version int
	if err := reopened.db.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil || version != SchemaVersion {
		t.Fatalf("user_version = %d, %v", version, err)
	}
}

func TestOpenRefusesFileFromIncompatibleFutureVersion(t *testing.T) {
	path := filepath.Join(t.TempDir(), FileName)
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SetMeta(context.Background(), MetaMinReaderVersion, fmt.Sprint(SchemaVersion+1)); err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(path); !errors.Is(err, ErrTooNew) {
		t.Fatalf("Open = %v, want ErrTooNew", err)
	}
}

func TestConcurrentWritersDoNotFail(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	batches := make([][]HistoryRecord, 8)
	for w := range batches {
		for i := 0; i < 25; i++ {
			batches[w] = append(batches[w], record(t, fmt.Sprintf("w%d-%d", w, i), int64(w*100+i+1)))
		}
	}
	var wg sync.WaitGroup
	errs := make(chan error, len(batches))
	for _, batch := range batches {
		wg.Add(1)
		go func(batch []HistoryRecord) {
			defer wg.Done()
			for _, rec := range batch {
				if err := store.PutHistory(ctx, []HistoryRecord{rec}); err != nil {
					errs <- err
					return
				}
				if _, err := store.HistoryPage(ctx, nil, 5); err != nil {
					errs <- err
					return
				}
			}
		}(batch)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	if n, _ := store.CountHistory(ctx); n != 200 {
		t.Fatalf("count = %d, want 200", n)
	}
}
