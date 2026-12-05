package library

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
)

// maxRunsPerRead caps one RunsSince call. The statistics panel reads at most
// a few months of runs; this keeps a runaway caller from pulling the table
// across the bridge in one go.
const maxRunsPerRead = 50000

// RunRecord is one upstream request the app made, kept for the upstream
// statistics panel. Doc is the run as the app wrote it; ID and At are copies
// used as the key and for ordering.
type RunRecord struct {
	ID  string
	At  int64
	Doc json.RawMessage
}

// ParseRunDoc checks that doc is a run with an id and a start time, and
// extracts the fields the table indexes.
func ParseRunDoc(doc json.RawMessage) (RunRecord, error) {
	trimmed := bytes.TrimSpace(doc)
	if len(trimmed) == 0 || trimmed[0] != '{' || !json.Valid(trimmed) {
		return RunRecord{}, errors.New("run is not a JSON object")
	}
	var head struct {
		ID any `json:"id"`
		At any `json:"at"`
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	if err := dec.Decode(&head); err != nil {
		return RunRecord{}, fmt.Errorf("run: %w", err)
	}
	id, _ := head.ID.(string)
	id = strings.TrimSpace(id)
	if id == "" {
		return RunRecord{}, errors.New("run has no id")
	}
	at := int64(0)
	if n, ok := head.At.(json.Number); ok {
		if f, err := n.Float64(); err == nil && !math.IsNaN(f) && !math.IsInf(f, 0) {
			at = int64(math.Round(f))
		}
	}
	if at <= 0 {
		return RunRecord{}, fmt.Errorf("run %s has no start time", id)
	}
	return RunRecord{ID: id, At: at, Doc: append(json.RawMessage(nil), trimmed...)}, nil
}

// PutRuns inserts or replaces runs in one transaction.
func (s *Store) PutRuns(ctx context.Context, records []RunRecord) error {
	if len(records) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	stmt, err := tx.PrepareContext(ctx, `INSERT OR REPLACE INTO upstream_runs (id, at, doc) VALUES (?, ?, ?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, record := range records {
		if _, err := stmt.ExecContext(ctx, record.ID, record.At, string(record.Doc)); err != nil {
			return fmt.Errorf("library: save run %s: %w", record.ID, err)
		}
	}
	return tx.Commit()
}

// RunsSince returns the runs that started at or after since, newest first.
// A positive limit keeps only the newest limit runs.
func (s *Store) RunsSince(ctx context.Context, since int64, limit int) ([]json.RawMessage, error) {
	if limit <= 0 || limit > maxRunsPerRead {
		limit = maxRunsPerRead
	}
	rows, err := s.db.QueryContext(ctx, `SELECT doc FROM upstream_runs WHERE at >= ? ORDER BY at DESC, id DESC LIMIT ?`, since, limit)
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

// CountRuns returns how many runs are stored.
func (s *Store) CountRuns(ctx context.Context) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM upstream_runs`).Scan(&n)
	return n, err
}

// DeleteRunsBefore removes runs that started before cutoff and returns how
// many went.
func (s *Store) DeleteRunsBefore(ctx context.Context, cutoff int64) (int, error) {
	result, err := s.db.ExecContext(ctx, `DELETE FROM upstream_runs WHERE at < ?`, cutoff)
	if err != nil {
		return 0, err
	}
	n, err := result.RowsAffected()
	return int(n), err
}

// ClearRuns removes every run and returns how many went.
func (s *Store) ClearRuns(ctx context.Context) (int, error) {
	result, err := s.db.ExecContext(ctx, `DELETE FROM upstream_runs`)
	if err != nil {
		return 0, err
	}
	n, err := result.RowsAffected()
	return int(n), err
}
