package backend

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
)

const appUpdateStateFileName = "app-update.json"

// appUpdateState is the updater's small on-disk state. It never leaves this
// machine: the install ID only seeds the local staged-rollout bucket.
type appUpdateState struct {
	InstallID string                   `json:"installId,omitempty"`
	Pending   *appUpdatePendingInstall `json:"pending,omitempty"`
}

// appUpdatePendingInstall records an update handed to the installer right
// before the app quit, so the next launch can report whether it worked.
type appUpdatePendingInstall struct {
	FromVersion string `json:"fromVersion"`
	ToVersion   string `json:"toVersion"`
	Kind        string `json:"kind"`
	StartedAt   string `json:"startedAt"`
}

var (
	appUpdateStateMu sync.Mutex
	// appUpdateStatePath is replaced in tests.
	appUpdateStatePath = func() (string, error) {
		root, err := configDataRoot()
		if err != nil {
			return "", err
		}
		return filepath.Join(root, appUpdateStateFileName), nil
	}
	// processInstallID stands in when the install ID cannot be stored, so
	// the rollout bucket at least stays stable for this run.
	processInstallID = sync.OnceValue(newInstallID)
)

func readAppUpdateStateLocked() (appUpdateState, error) {
	path, err := appUpdateStatePath()
	if err != nil {
		return appUpdateState{}, err
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return appUpdateState{}, nil
	}
	if err != nil {
		return appUpdateState{}, err
	}
	var state appUpdateState
	if json.Unmarshal(data, &state) != nil {
		// A damaged file only costs the rollout bucket and a pending notice.
		return appUpdateState{}, nil
	}
	return state, nil
}

func writeAppUpdateStateLocked(state appUpdateState) error {
	path, err := appUpdateStatePath()
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), secureDirMode); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, append(data, '\n'), secureFileMode); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// updateAppUpdateState applies fn to the stored state and writes it back.
func updateAppUpdateState(fn func(*appUpdateState)) error {
	appUpdateStateMu.Lock()
	defer appUpdateStateMu.Unlock()
	state, err := readAppUpdateStateLocked()
	if err != nil {
		return err
	}
	fn(&state)
	return writeAppUpdateStateLocked(state)
}

// appUpdateInstallID returns this install's random ID, creating it on first
// use.
func appUpdateInstallID() string {
	appUpdateStateMu.Lock()
	defer appUpdateStateMu.Unlock()
	state, err := readAppUpdateStateLocked()
	if err != nil {
		return processInstallID()
	}
	if validInstallID(state.InstallID) {
		return state.InstallID
	}
	state.InstallID = newInstallID()
	if writeAppUpdateStateLocked(state) != nil {
		return processInstallID()
	}
	return state.InstallID
}

func newInstallID() string {
	var buf [16]byte
	if _, err := rand.Read(buf[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(buf[:])
}

func validInstallID(id string) bool {
	if len(id) != 32 {
		return false
	}
	for _, ch := range id {
		if (ch < '0' || ch > '9') && (ch < 'a' || ch > 'f') {
			return false
		}
	}
	return true
}
