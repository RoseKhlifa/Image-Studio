package library

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

// starredRecord 造一条带 starred 字段的记录；starred 传 false 时写 "starred":false，
// 传 nil 时整个字段不写。
func starredRecord(t *testing.T, id string, createdAt int64, starred *bool, savedPath string) HistoryRecord {
	t.Helper()
	fields := []string{
		fmt.Sprintf(`"id":%q`, id),
		fmt.Sprintf(`"createdAt":%d`, createdAt),
		`"prompt":"prompt"`,
		`"mode":"generate"`,
	}
	if starred != nil {
		fields = append(fields, fmt.Sprintf(`"starred":%t`, *starred))
	}
	if savedPath != "" {
		fields = append(fields, fmt.Sprintf(`"savedPath":%q`, savedPath))
	}
	rec, err := ParseHistoryDoc(json.RawMessage("{" + strings.Join(fields, ",") + "}"))
	if err != nil {
		t.Fatal(err)
	}
	return rec
}

func boolPtr(v bool) *bool { return &v }

func TestStarredHistoryFindsUnpagedRecords(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	records := []HistoryRecord{}
	// 一千条记录里只有三条加了星，而且都在最旧的那一头：翻页根本到不了。
	for i := 0; i < 1000; i++ {
		records = append(records, starredRecord(t, fmt.Sprintf("plain-%04d", i), int64(100000+i), nil, ""))
	}
	records = append(records,
		starredRecord(t, "star-old", 300, boolPtr(true), ""),
		starredRecord(t, "star-mid", 400, boolPtr(true), ""),
		starredRecord(t, "star-new", 500, boolPtr(true), ""),
		starredRecord(t, "unstarred", 600, boolPtr(false), ""),
	)
	if err := store.PutHistory(ctx, records); err != nil {
		t.Fatal(err)
	}

	docs, err := store.StarredHistory(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	ids := make([]string, 0, len(docs))
	for _, doc := range docs {
		ids = append(ids, docID(t, doc))
	}
	// 新的在前，starred:false 和没有这个字段的都不算。
	if got, want := strings.Join(ids, ","), "star-new,star-mid,star-old"; got != want {
		t.Fatalf("starred history = %q, want %q", got, want)
	}

	limited, err := store.StarredHistory(ctx, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(limited) != 2 || docID(t, limited[0]) != "star-new" {
		t.Fatalf("limit did not keep the newest two: %d", len(limited))
	}
}

func TestStarredHistoryUsesTheIndex(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	if err := store.PutHistory(ctx, []HistoryRecord{starredRecord(t, "a", 100, boolPtr(true), "")}); err != nil {
		t.Fatal(err)
	}
	rows, err := store.db.QueryContext(ctx, `EXPLAIN QUERY PLAN
		SELECT doc FROM history WHERE json_extract(doc, '$.starred') = 1 ORDER BY created_at DESC, id DESC`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	plan := strings.Builder{}
	for rows.Next() {
		var id, parent, notUsed int
		var detail string
		if err := rows.Scan(&id, &parent, &notUsed, &detail); err != nil {
			t.Fatal(err)
		}
		plan.WriteString(detail + "\n")
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	// 走部分索引，而不是整表扫一遍再排序。
	if !strings.Contains(plan.String(), "history_starred") {
		t.Fatalf("starred query does not use its index:\n%s", plan.String())
	}
}

func TestStarUpdateKeepsOneRecord(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	if err := store.PutHistory(ctx, []HistoryRecord{starredRecord(t, "a", 100, nil, "")}); err != nil {
		t.Fatal(err)
	}
	// 加星就是把同一条整体写回去。
	if err := store.PutHistory(ctx, []HistoryRecord{starredRecord(t, "a", 100, boolPtr(true), "")}); err != nil {
		t.Fatal(err)
	}
	count, err := store.CountHistory(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("history count = %d, want 1", count)
	}
	if docs, err := store.StarredHistory(ctx, 0); err != nil || len(docs) != 1 {
		t.Fatalf("starred = %d (%v), want 1", len(docs), err)
	}
	// 取消星标后不再出现在列表里。
	if err := store.PutHistory(ctx, []HistoryRecord{starredRecord(t, "a", 100, boolPtr(false), "")}); err != nil {
		t.Fatal(err)
	}
	if docs, err := store.StarredHistory(ctx, 0); err != nil || len(docs) != 0 {
		t.Fatalf("starred after unstar = %d (%v), want 0", len(docs), err)
	}
}

func TestHistoryBySavedPath(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	records := []HistoryRecord{
		starredRecord(t, "first", 100, nil, `C:\out\images\a.png`),
		starredRecord(t, "second", 200, nil, `C:\out\images\b.png`),
		starredRecord(t, "no-file", 300, nil, ""),
	}
	for i := 0; i < 500; i++ {
		records = append(records, starredRecord(t, fmt.Sprintf("filler-%03d", i), int64(1000+i), nil, fmt.Sprintf(`C:\out\images\f%03d.png`, i)))
	}
	if err := store.PutHistory(ctx, records); err != nil {
		t.Fatal(err)
	}

	doc, ok, err := store.HistoryBySavedPath(ctx, `C:\out\images\b.png`)
	if err != nil || !ok {
		t.Fatalf("lookup failed: ok=%v err=%v", ok, err)
	}
	if got := docID(t, doc); got != "second" {
		t.Fatalf("saved path lookup = %q, want %q", got, "second")
	}

	if _, ok, err := store.HistoryBySavedPath(ctx, `C:\out\images\missing.png`); err != nil || ok {
		t.Fatalf("unknown path should not match: ok=%v err=%v", ok, err)
	}
	// 空路径不要去匹配那些没有 savedPath 的记录。
	if _, ok, err := store.HistoryBySavedPath(ctx, "   "); err != nil || ok {
		t.Fatalf("blank path should not match: ok=%v err=%v", ok, err)
	}
}

func TestLibraryStillOpensWithOlderMinReader(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	// v3 只加索引，老版本仍然允许打开这个文件。
	value, ok, err := store.Meta(ctx, MetaMinReaderVersion)
	if err != nil || !ok {
		t.Fatalf("min reader version missing: ok=%v err=%v", ok, err)
	}
	if value != "1" {
		t.Fatalf("min reader version = %q, want 1", value)
	}
	var version int
	if err := store.db.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&version); err != nil {
		t.Fatal(err)
	}
	if version != SchemaVersion {
		t.Fatalf("user_version = %d, want %d", version, SchemaVersion)
	}
}
