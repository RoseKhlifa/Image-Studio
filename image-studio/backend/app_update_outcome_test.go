package backend

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestAppUpdateOutcomeFor(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	pending := func(startedAt time.Time) *appUpdatePendingInstall {
		return &appUpdatePendingInstall{FromVersion: "1.3.6", ToVersion: "1.4.0", Kind: "windows-installer", StartedAt: startedAt.Format(time.RFC3339)}
	}
	recent := now.Add(-time.Minute)
	for _, tc := range []struct {
		name    string
		pending *appUpdatePendingInstall
		current string
		want    string
	}{
		{"nothing pending", nil, "1.4.0", ""},
		{"updated", pending(recent), "1.4.0", AppUpdateOutcomeUpdated},
		{"still the old version", pending(recent), "1.3.6", AppUpdateOutcomeFailed},
		{"newer installed by hand", pending(recent), "1.5.0", ""},
		{"too old to mention", pending(now.Add(-15 * 24 * time.Hour)), "1.3.6", ""},
		{"damaged record", &appUpdatePendingInstall{ToVersion: "1.4.0", StartedAt: "yesterday"}, "1.3.6", ""},
		{"unknown running version", pending(recent), "dev", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := appUpdateOutcomeFor(tc.pending, tc.current, now)
			if got.Result != tc.want {
				t.Fatalf("result = %q, want %q (%+v)", got.Result, tc.want, got)
			}
			if tc.want != "" && (got.FromVersion != "1.3.6" || got.ToVersion != "1.4.0" || got.CurrentVersion != tc.current) {
				t.Fatalf("outcome = %+v", got)
			}
		})
	}
}

func TestConsumeAppUpdateOutcomeReportsOnceAndCleansUp(t *testing.T) {
	setupUpdateTest(t, "1.4.0")
	original := scheduleAppUpdateCleanup
	scheduleAppUpdateCleanup = func(cleanup func()) { cleanup() }
	t.Cleanup(func() { scheduleAppUpdateCleanup = original })

	root, err := appUpdateDownloadsDir()
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"1.3.6", "1.4.0", "1.5.0", "junk"} {
		if err := os.MkdirAll(filepath.Join(root, name), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := updateAppUpdateState(func(state *appUpdateState) {
		state.Pending = &appUpdatePendingInstall{FromVersion: "1.3.6", ToVersion: "1.4.0", Kind: "windows-portable", StartedAt: time.Now().UTC().Format(time.RFC3339)}
	}); err != nil {
		t.Fatal(err)
	}

	svc := new(Service)
	if got := svc.ConsumeAppUpdateOutcome(); got.Result != AppUpdateOutcomeUpdated || got.CurrentVersion != "1.4.0" {
		t.Fatalf("first outcome = %+v", got)
	}
	if got := svc.ConsumeAppUpdateOutcome(); got.Result != "" {
		t.Fatalf("the outcome must be reported once, got %+v", got)
	}
	if readPendingInstall(t) != nil {
		t.Fatal("the pending record must be cleared")
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "1.5.0" {
		t.Fatalf("downloads left: %v", entries)
	}
}
