// Package library keeps history records, settings and upstream run statistics
// in one SQLite file in the app's data directory.
//
// The webview's own storage (IndexedDB, localStorage) belongs to the browser
// engine, which may evict it when the disk runs low. This file is only removed
// when the user removes it. The format is meant to outlive this Go code: any
// SQLite client can read it, and docs/local-data.md describes the tables.
package library

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

const (
	// SchemaVersion is written to PRAGMA user_version. Version 2 added the
	// upstream_runs table; version 3 added two indexes read out of the stored
	// doc. Older versions still open the file: they never touch the new table,
	// and SQLite keeps the new indexes up to date behind their writes.
	SchemaVersion = 3

	// DirName and FileName place the database at <data root>/library/library.db.
	DirName  = "library"
	FileName = "library.db"

	// MetaMinReaderVersion names the oldest SchemaVersion that may still open
	// the file. A later version that changes existing tables raises it, so an
	// older app refuses the file instead of misreading it.
	MetaMinReaderVersion = "min_reader_version"

	defaultPageSize = 24
	maxPageSize     = 500
)

// ErrTooNew means the file was written by a version this one cannot read.
var ErrTooNew = errors.New("library: the database was written by a newer version")

// Path returns where the library lives for a data root.
func Path(dataRoot string) string {
	return filepath.Join(dataRoot, DirName, FileName)
}

// Store is an open library file. It is safe for concurrent use.
type Store struct {
	db   *sql.DB
	path string
}

// HistoryRecord is one history entry. Doc is the item as the app wrote it;
// the other fields are copies of it used for ordering and search.
type HistoryRecord struct {
	ID         string
	CreatedAt  int64
	Mode       string
	SearchText string
	Doc        json.RawMessage
}

// HistoryCursor marks where the next page starts: entries strictly older
// than it in (createdAt, id) order.
type HistoryCursor struct {
	CreatedAt int64  `json:"createdAt"`
	ID        string `json:"id"`
}

// HistoryPage is one page of history, newest first.
type HistoryPage struct {
	Items      []json.RawMessage `json:"items"`
	NextCursor *HistoryCursor    `json:"nextCursor"`
}

var schemaV1 = []string{
	`CREATE TABLE IF NOT EXISTS meta (
		key   TEXT PRIMARY KEY,
		value TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS history (
		id          TEXT PRIMARY KEY,
		created_at  INTEGER NOT NULL,
		mode        TEXT NOT NULL DEFAULT 'generate',
		search_text TEXT NOT NULL DEFAULT '',
		doc         TEXT NOT NULL,
		updated_at  INTEGER NOT NULL
	)`,
	`CREATE INDEX IF NOT EXISTS history_by_created ON history (created_at DESC, id DESC)`,
	`CREATE TABLE IF NOT EXISTS settings (
		key        TEXT PRIMARY KEY,
		value      TEXT NOT NULL,
		updated_at INTEGER NOT NULL
	)`,
}

// schemaV2 only adds tables, so min_reader_version stays at 1.
var schemaV2 = []string{
	`CREATE TABLE IF NOT EXISTS upstream_runs (
		id  TEXT PRIMARY KEY,
		at  INTEGER NOT NULL,
		doc TEXT NOT NULL
	)`,
	`CREATE INDEX IF NOT EXISTS upstream_runs_by_at ON upstream_runs (at DESC)`,
}

// schemaV3 只加索引，没有改动已有的表，min_reader_version 仍然是 1。
//
// 两个索引都从 doc 里算出来，不是单独的列：旧版本不认识新列，它整条覆盖写回来时
// 会把列清空，而从 doc 算出来的索引由 SQLite 自己维护，谁写都不会错。
var schemaV3 = []string{
	// 只看星标：加过星的记录很少，用部分索引，没加星的记录不占地方。
	`CREATE INDEX IF NOT EXISTS history_starred ON history (created_at DESC, id DESC)
		WHERE json_extract(doc, '$.starred') = 1`,
	// 按出图文件找记录（修改链顺着源图往上找）。
	`CREATE INDEX IF NOT EXISTS history_by_saved_path ON history (json_extract(doc, '$.savedPath'))`,
}

// Open opens the library at path, creating the file and its folder if needed.
func Open(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	dsn := path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(1)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	// One connection serialises every statement. The workload is tiny, and it
	// rules out SQLITE_BUSY between our own readers and writers.
	db.SetMaxOpenConns(1)
	store := &Store{db: db, path: path}
	if err := store.migrate(context.Background()); err != nil {
		_ = db.Close()
		return nil, err
	}
	return store, nil
}

// Path returns the database file this store was opened from.
func (s *Store) Path() string { return s.path }

// Close checkpoints and closes the database.
func (s *Store) Close() error { return s.db.Close() }

func (s *Store) migrate(ctx context.Context) error {
	var version int
	if err := s.db.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&version); err != nil {
		return fmt.Errorf("library: read schema version: %w", err)
	}
	if version >= SchemaVersion {
		minReader, ok, err := s.Meta(ctx, MetaMinReaderVersion)
		if err != nil {
			return err
		}
		if ok {
			if need, err := strconv.Atoi(minReader); err == nil && need > SchemaVersion {
				return fmt.Errorf("%w (needs schema %d, this version reads %d)", ErrTooNew, need, SchemaVersion)
			}
		}
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	// Every statement is idempotent, so a version 1 file just gains the new
	// tables.
	for _, stmts := range [][]string{schemaV1, schemaV2, schemaV3} {
		for _, stmt := range stmts {
			if _, err := tx.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("library: create schema: %w", err)
			}
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)`, MetaMinReaderVersion, "1"); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, fmt.Sprintf(`PRAGMA user_version = %d`, SchemaVersion)); err != nil {
		return err
	}
	return tx.Commit()
}

// ParseHistoryDoc checks that doc is a history item with an id and a creation
// time, and extracts the fields the table indexes.
func ParseHistoryDoc(doc json.RawMessage) (HistoryRecord, error) {
	trimmed := bytes.TrimSpace(doc)
	if len(trimmed) == 0 || trimmed[0] != '{' || !json.Valid(trimmed) {
		return HistoryRecord{}, errors.New("history item is not a JSON object")
	}
	var head struct {
		ID            any `json:"id"`
		CreatedAt     any `json:"createdAt"`
		Mode          any `json:"mode"`
		Prompt        any `json:"prompt"`
		RevisedPrompt any `json:"revisedPrompt"`
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	if err := dec.Decode(&head); err != nil {
		return HistoryRecord{}, fmt.Errorf("history item: %w", err)
	}
	id, _ := head.ID.(string)
	id = strings.TrimSpace(id)
	if id == "" {
		return HistoryRecord{}, errors.New("history item has no id")
	}
	createdAt := int64(0)
	if n, ok := head.CreatedAt.(json.Number); ok {
		if f, err := n.Float64(); err == nil && !math.IsNaN(f) && !math.IsInf(f, 0) {
			createdAt = int64(math.Round(f))
		}
	}
	if createdAt <= 0 {
		return HistoryRecord{}, fmt.Errorf("history item %s has no creation time", id)
	}
	mode, _ := head.Mode.(string)
	if mode != "edit" {
		mode = "generate"
	}
	prompt, _ := head.Prompt.(string)
	revised, _ := head.RevisedPrompt.(string)
	return HistoryRecord{
		ID:         id,
		CreatedAt:  createdAt,
		Mode:       mode,
		SearchText: strings.ToLower(strings.TrimSpace(prompt + " " + revised)),
		Doc:        append(json.RawMessage(nil), trimmed...),
	}, nil
}

// PutHistory inserts or replaces records in one transaction.
func (s *Store) PutHistory(ctx context.Context, records []HistoryRecord) error {
	if len(records) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	stmt, err := tx.PrepareContext(ctx, `INSERT OR REPLACE INTO history (id, created_at, mode, search_text, doc, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	now := time.Now().UnixMilli()
	for _, record := range records {
		if _, err := stmt.ExecContext(ctx, record.ID, record.CreatedAt, record.Mode, record.SearchText, string(record.Doc), now); err != nil {
			return fmt.Errorf("library: save history %s: %w", record.ID, err)
		}
	}
	return tx.Commit()
}

// GetHistory returns one stored item.
func (s *Store) GetHistory(ctx context.Context, id string) (json.RawMessage, bool, error) {
	var doc string
	err := s.db.QueryRowContext(ctx, `SELECT doc FROM history WHERE id = ?`, id).Scan(&doc)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	return json.RawMessage(doc), true, nil
}

// HistoryPage returns up to limit items older than cursor, newest first. A nil
// cursor starts from the newest item.
func (s *Store) HistoryPage(ctx context.Context, cursor *HistoryCursor, limit int) (HistoryPage, error) {
	if limit <= 0 {
		limit = defaultPageSize
	}
	if limit > maxPageSize {
		limit = maxPageSize
	}
	var rows *sql.Rows
	var err error
	if cursor == nil {
		rows, err = s.db.QueryContext(ctx, `SELECT id, created_at, doc FROM history ORDER BY created_at DESC, id DESC LIMIT ?`, limit+1)
	} else {
		rows, err = s.db.QueryContext(ctx, `SELECT id, created_at, doc FROM history
			WHERE created_at < ? OR (created_at = ? AND id < ?)
			ORDER BY created_at DESC, id DESC LIMIT ?`, cursor.CreatedAt, cursor.CreatedAt, cursor.ID, limit+1)
	}
	if err != nil {
		return HistoryPage{}, err
	}
	defer rows.Close()
	page := HistoryPage{Items: make([]json.RawMessage, 0, limit)}
	var last HistoryCursor
	for rows.Next() {
		var id, doc string
		var createdAt int64
		if err := rows.Scan(&id, &createdAt, &doc); err != nil {
			return HistoryPage{}, err
		}
		if len(page.Items) == limit {
			page.NextCursor = &HistoryCursor{CreatedAt: last.CreatedAt, ID: last.ID}
			break
		}
		page.Items = append(page.Items, json.RawMessage(doc))
		last = HistoryCursor{CreatedAt: createdAt, ID: id}
	}
	return page, rows.Err()
}

// AllHistory returns every item newest first, or the newest limit items when
// limit is positive.
func (s *Store) AllHistory(ctx context.Context, limit int) ([]json.RawMessage, error) {
	query := `SELECT doc FROM history ORDER BY created_at DESC, id DESC`
	args := []any{}
	if limit > 0 {
		query += ` LIMIT ?`
		args = append(args, limit)
	}
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []json.RawMessage{}
	for rows.Next() {
		var doc string
		if err := rows.Scan(&doc); err != nil {
			return nil, err
		}
		out = append(out, json.RawMessage(doc))
	}
	return out, rows.Err()
}

// StarredHistory 返回加过星的记录，新的在前；limit 为正时只取最新的那些。
// 筛选在数据库里做，所以还没翻到的旧记录也找得到。
func (s *Store) StarredHistory(ctx context.Context, limit int) ([]json.RawMessage, error) {
	query := `SELECT doc FROM history WHERE json_extract(doc, '$.starred') = 1 ORDER BY created_at DESC, id DESC`
	args := []any{}
	if limit > 0 {
		query += ` LIMIT ?`
		args = append(args, limit)
	}
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []json.RawMessage{}
	for rows.Next() {
		var doc string
		if err := rows.Scan(&doc); err != nil {
			return nil, err
		}
		out = append(out, json.RawMessage(doc))
	}
	return out, rows.Err()
}

// HistoryBySavedPath 找出图文件正好是这个路径的记录。同一个路径理论上只有一条，
// 真有多条时返回最新的那条。
func (s *Store) HistoryBySavedPath(ctx context.Context, path string) (json.RawMessage, bool, error) {
	if strings.TrimSpace(path) == "" {
		return nil, false, nil
	}
	var doc string
	err := s.db.QueryRowContext(ctx, `SELECT doc FROM history
		WHERE json_extract(doc, '$.savedPath') = ?
		ORDER BY created_at DESC, id DESC LIMIT 1`, path).Scan(&doc)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	return json.RawMessage(doc), true, nil
}

// MissingHistory returns the ids that are not stored.
func (s *Store) MissingHistory(ctx context.Context, ids []string) ([]string, error) {
	missing := []string{}
	for _, id := range ids {
		var one int
		err := s.db.QueryRowContext(ctx, `SELECT 1 FROM history WHERE id = ?`, id).Scan(&one)
		if errors.Is(err, sql.ErrNoRows) {
			missing = append(missing, id)
			continue
		}
		if err != nil {
			return nil, err
		}
	}
	return missing, nil
}

// CountHistory returns how many items are stored.
func (s *Store) CountHistory(ctx context.Context) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM history`).Scan(&n)
	return n, err
}

// DeleteHistory removes the given items. Unknown ids are ignored.
func (s *Store) DeleteHistory(ctx context.Context, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, `DELETE FROM history WHERE id = ?`, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// DeleteHistoryBefore removes items created before cutoff and returns their ids.
func (s *Store) DeleteHistoryBefore(ctx context.Context, cutoff int64) ([]string, error) {
	return s.deleteHistoryWhere(ctx, `created_at < ?`, cutoff)
}

// ClearHistory removes every item and returns their ids.
func (s *Store) ClearHistory(ctx context.Context) ([]string, error) {
	return s.deleteHistoryWhere(ctx, `1 = 1`)
}

func (s *Store) deleteHistoryWhere(ctx context.Context, where string, args ...any) ([]string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	rows, err := tx.QueryContext(ctx, `SELECT id FROM history WHERE `+where, args...)
	if err != nil {
		return nil, err
	}
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	if _, err := tx.ExecContext(ctx, `DELETE FROM history WHERE `+where, args...); err != nil {
		return nil, err
	}
	return ids, tx.Commit()
}

// Settings returns every stored setting.
func (s *Store) Settings(ctx context.Context) (map[string]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT key, value FROM settings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var key, value string
		if err := rows.Scan(&key, &value); err != nil {
			return nil, err
		}
		out[key] = value
	}
	return out, rows.Err()
}

// UpdateSettings writes set and deletes remove in one transaction.
func (s *Store) UpdateSettings(ctx context.Context, set map[string]string, remove []string) error {
	if len(set) == 0 && len(remove) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	now := time.Now().UnixMilli()
	for key, value := range set {
		if strings.TrimSpace(key) == "" {
			continue
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)`, key, value, now); err != nil {
			return err
		}
	}
	for _, key := range remove {
		if _, err := tx.ExecContext(ctx, `DELETE FROM settings WHERE key = ?`, key); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Meta returns a bookkeeping value.
func (s *Store) Meta(ctx context.Context, key string) (string, bool, error) {
	var value string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM meta WHERE key = ?`, key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return value, true, nil
}

// SetMeta stores a bookkeeping value.
func (s *Store) SetMeta(ctx context.Context, key, value string) error {
	_, err := s.db.ExecContext(ctx, `INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, key, value)
	return err
}
