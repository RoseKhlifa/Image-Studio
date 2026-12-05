package backend

import (
	"encoding/json"
	"testing"
)

func TestLibraryRunsRoundTripThroughTheService(t *testing.T) {
	svc, _ := newLibraryTestService(t)
	runs := []json.RawMessage{
		json.RawMessage(`{"id":"r1","at":1000,"outcome":"success","profileId":"p1"}`),
		json.RawMessage(`{"id":"r2","at":2000,"outcome":"failure","profileId":"p1","errorKind":"rate_limited"}`),
		// No start time: cannot be ordered or pruned, so it is skipped.
		json.RawMessage(`{"id":"r3","outcome":"success"}`),
	}
	if err := svc.LibraryRunsPut(runs); err != nil {
		t.Fatal(err)
	}
	got, err := svc.LibraryRunsSince(0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("stored %d runs, want 2: %s", len(got), got)
	}
	var newest struct {
		ID        string `json:"id"`
		ErrorKind string `json:"errorKind"`
	}
	if err := json.Unmarshal(got[0], &newest); err != nil {
		t.Fatal(err)
	}
	if newest.ID != "r2" || newest.ErrorKind != "rate_limited" {
		t.Fatalf("newest run = %+v", newest)
	}

	if n, err := svc.LibraryRunsDeleteBefore(1500); err != nil || n != 1 {
		t.Fatalf("deleted %d, %v", n, err)
	}
	if n, err := svc.LibraryRunsClear(); err != nil || n != 1 {
		t.Fatalf("cleared %d, %v", n, err)
	}
}
