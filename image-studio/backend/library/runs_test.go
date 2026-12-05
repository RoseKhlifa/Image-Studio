package library

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"path/filepath"
	"testing"
)

func runRecord(t *testing.T, id string, at int64) RunRecord {
	t.Helper()
	doc := fmt.Sprintf(`{"id":%q,"at":%d,"outcome":"success","profileId":"p1","durationMs":42000}`, id, at)
	rec, err := ParseRunDoc(json.RawMessage(doc))
	if err != nil {
		t.Fatal(err)
	}
	return rec
}

func runIDs(t *testing.T, docs []json.RawMessage) []string {
	t.Helper()
	ids := make([]string, 0, len(docs))
	for _, doc := range docs {
		ids = append(ids, docID(t, doc))
	}
	return ids
}

func TestParseRunDocKeepsTheWholeRun(t *testing.T) {
	rec, err := ParseRunDoc(json.RawMessage(` {"id":" r1 ","at":1733312345678.6,"outcome":"failure","errorKind":"rate_limited"} `))
	if err != nil {
		t.Fatal(err)
	}
	if rec.ID != "r1" || rec.At != 1733312345679 {
		t.Fatalf("unexpected record %+v", rec)
	}
	if string(rec.Doc) != `{"id":" r1 ","at":1733312345678.6,"outcome":"failure","errorKind":"rate_limited"}` {
		t.Fatalf("doc must be stored as written, got %s", rec.Doc)
	}
}

func TestParseRunDocRejectsIncompleteRuns(t *testing.T) {
	for _, doc := range []string{
		``,
		`[]`,
		`{"at":1733312345678}`,
		`{"id":"  ","at":1733312345678}`,
		`{"id":"r1"}`,
		`{"id":"r1","at":"soon"}`,
		`{"id":"r1","at":0}`,
	} {
		if _, err := ParseRunDoc(json.RawMessage(doc)); err == nil {
			t.Fatalf("expected %q to be rejected", doc)
		}
	}
}

func TestRunsSinceIsNewestFirstAndHonoursLimit(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	if err := store.PutRuns(ctx, []RunRecord{
		runRecord(t, "old", 1000),
		runRecord(t, "mid", 2000),
		runRecord(t, "new", 3000),
	}); err != nil {
		t.Fatal(err)
	}
	// Writing the same id again replaces the run instead of adding one.
	if err := store.PutRuns(ctx, []RunRecord{runRecord(t, "mid", 2000)}); err != nil {
		t.Fatal(err)
	}
	if n, err := store.CountRuns(ctx); err != nil || n != 3 {
		t.Fatalf("count = %d, %v", n, err)
	}

	docs, err := store.RunsSince(ctx, 2000, 0)
	if err != nil {
		t.Fatal(err)
	}
	if got := runIDs(t, docs); len(got) != 2 || got[0] != "new" || got[1] != "mid" {
		t.Fatalf("runs since 2000 = %v", got)
	}
	docs, err = store.RunsSince(ctx, 0, 1)
	if err != nil {
		t.Fatal(err)
	}
	if got := runIDs(t, docs); len(got) != 1 || got[0] != "new" {
		t.Fatalf("newest run = %v", got)
	}
}

func TestDeleteRunsBeforeAndClear(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	if err := store.PutRuns(ctx, []RunRecord{
		runRecord(t, "a", 1000),
		runRecord(t, "b", 2000),
		runRecord(t, "c", 3000),
	}); err != nil {
		t.Fatal(err)
	}
	if n, err := store.DeleteRunsBefore(ctx, 2500); err != nil || n != 2 {
		t.Fatalf("deleted %d, %v", n, err)
	}
	docs, err := store.RunsSince(ctx, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if got := runIDs(t, docs); len(got) != 1 || got[0] != "c" {
		t.Fatalf("left = %v", got)
	}
	if n, err := store.ClearRuns(ctx); err != nil || n != 1 {
		t.Fatalf("cleared %d, %v", n, err)
	}
	if n, err := store.CountRuns(ctx); err != nil || n != 0 {
		t.Fatalf("count after clear = %d, %v", n, err)
	}
}

// A file written by a version 1 app keeps its history and gains the runs
// table, and still tells version 1 apps they may open it.
func TestVersionOneFileGainsTheRunsTable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "Image Studio", DirName, FileName)
	if err := writeVersionOneFile(path); err != nil {
		t.Fatal(err)
	}
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	ctx := context.Background()

	if _, ok, err := store.GetHistory(ctx, "kept"); err != nil || !ok {
		t.Fatalf("history from the version 1 file: ok=%v err=%v", ok, err)
	}
	if err := store.PutRuns(ctx, []RunRecord{runRecord(t, "r1", 1000)}); err != nil {
		t.Fatal(err)
	}
	var version int
	if err := store.db.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil || version != SchemaVersion {
		t.Fatalf("user_version = %d, %v", version, err)
	}
	if minReader, ok, err := store.Meta(ctx, MetaMinReaderVersion); err != nil || !ok || minReader != "1" {
		t.Fatalf("min reader version = %q (ok=%v, %v), want 1", minReader, ok, err)
	}
}

func writeVersionOneFile(path string) error {
	store, err := Open(path)
	if err != nil {
		return err
	}
	if err := store.PutHistory(context.Background(), []HistoryRecord{{
		ID: "kept", CreatedAt: 1000, Mode: "generate", Doc: json.RawMessage(`{"id":"kept","createdAt":1000}`),
	}}); err != nil {
		_ = store.Close()
		return err
	}
	if err := store.Close(); err != nil {
		return err
	}
	// Turn the file back into what a version 1 app wrote.
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return err
	}
	defer db.Close()
	for _, stmt := range []string{
		`DROP INDEX upstream_runs_by_at`,
		`DROP TABLE upstream_runs`,
		`PRAGMA user_version = 1`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}
