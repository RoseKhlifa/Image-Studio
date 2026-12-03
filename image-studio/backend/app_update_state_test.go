package backend

import (
	"os"
	"path/filepath"
	"testing"
)

func useTempAppUpdateState(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "state", appUpdateStateFileName)
	original := appUpdateStatePath
	appUpdateStatePath = func() (string, error) { return path, nil }
	t.Cleanup(func() { appUpdateStatePath = original })
	return path
}

func TestAppUpdateInstallIDIsCreatedOnceAndReused(t *testing.T) {
	path := useTempAppUpdateState(t)
	first := appUpdateInstallID()
	if !validInstallID(first) {
		t.Fatalf("install ID %q is not 32 lowercase hex characters", first)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("install ID was not stored: %v", err)
	}
	if again := appUpdateInstallID(); again != first {
		t.Fatalf("install ID changed from %q to %q", first, again)
	}
}

func TestAppUpdateInstallIDReplacesInvalidValues(t *testing.T) {
	path := useTempAppUpdateState(t)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(`{"installId":"NOT-HEX","pending":{"toVersion":"1.4.0"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	id := appUpdateInstallID()
	if !validInstallID(id) {
		t.Fatalf("invalid install ID %q was kept", id)
	}
	appUpdateStateMu.Lock()
	state, err := readAppUpdateStateLocked()
	appUpdateStateMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if state.Pending == nil || state.Pending.ToVersion != "1.4.0" {
		t.Fatalf("replacing the install ID must keep the pending update, got %+v", state.Pending)
	}
}

func TestAppUpdateStateSurvivesDamagedFile(t *testing.T) {
	path := useTempAppUpdateState(t)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := updateAppUpdateState(func(state *appUpdateState) {
		state.Pending = &appUpdatePendingInstall{FromVersion: "1.3.6", ToVersion: "1.4.0"}
	}); err != nil {
		t.Fatal(err)
	}
	appUpdateStateMu.Lock()
	state, err := readAppUpdateStateLocked()
	appUpdateStateMu.Unlock()
	if err != nil || state.Pending == nil || state.Pending.FromVersion != "1.3.6" {
		t.Fatalf("state after rewrite = %+v, %v", state, err)
	}
	if _, err := os.Stat(path + ".tmp"); !os.IsNotExist(err) {
		t.Fatal("the temporary file must not be left behind")
	}
}

func TestValidInstallID(t *testing.T) {
	for id, want := range map[string]bool{
		"0123456789abcdef0123456789abcdef":  true,
		"0123456789ABCDEF0123456789ABCDEF":  false,
		"0123456789abcdef":                  false,
		"0123456789abcdef0123456789abcdeg":  false,
		"":                                  false,
		"0123456789abcdef0123456789abcdef0": false,
	} {
		if got := validInstallID(id); got != want {
			t.Fatalf("validInstallID(%q) = %v, want %v", id, got, want)
		}
	}
}
