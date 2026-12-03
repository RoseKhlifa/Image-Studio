package backend

import (
	"os"
	"path/filepath"
	"time"

	"image-studio/shared/updater"
)

const (
	AppUpdateOutcomeUpdated = "updated"
	AppUpdateOutcomeFailed  = "failed"

	// appUpdateOutcomeMaxAge drops records too old to be worth a notice.
	appUpdateOutcomeMaxAge = 14 * 24 * time.Hour
	// appUpdateCleanupDelay gives a finished installer time to exit before
	// its package is deleted.
	appUpdateCleanupDelay = 15 * time.Second
)

// AppUpdateOutcome reports how the last in-app update went. Result is empty
// when there is nothing to report.
type AppUpdateOutcome struct {
	Result         string `json:"result"`
	FromVersion    string `json:"fromVersion"`
	ToVersion      string `json:"toVersion"`
	CurrentVersion string `json:"currentVersion"`
	// RenamedTo is the executable's new file name when the update renamed it
	// to the new version's release name.
	RenamedTo string `json:"renamedTo,omitempty"`
}

// scheduleAppUpdateCleanup runs the download cleanup later; replaced in tests.
var scheduleAppUpdateCleanup = func(cleanup func()) { time.AfterFunc(appUpdateCleanupDelay, cleanup) }

// ConsumeAppUpdateOutcome reports, once, whether the update handed to the
// installer before the last exit is the version running now. It also
// removes downloaded packages that are no longer needed.
func (s *Service) ConsumeAppUpdateOutcome() AppUpdateOutcome {
	current, _ := currentDesktopAppVersion()
	scheduleAppUpdateCleanup(func() { removeStaleAppUpdateDownloads(current) })
	outcome := appUpdateOutcomeFor(takePendingAppUpdate(), current, time.Now())
	if outcome.Result == AppUpdateOutcomeUpdated && appUpdateRenamedFromName() != "" {
		if exe, err := appExecutablePath(); err == nil {
			outcome.RenamedTo = filepath.Base(exe)
		}
	}
	return outcome
}

// takePendingAppUpdate returns the recorded update attempt and forgets it.
func takePendingAppUpdate() *appUpdatePendingInstall {
	appUpdateStateMu.Lock()
	defer appUpdateStateMu.Unlock()
	state, err := readAppUpdateStateLocked()
	if err != nil || state.Pending == nil {
		return nil
	}
	pending := state.Pending
	state.Pending = nil
	_ = writeAppUpdateStateLocked(state)
	return pending
}

func appUpdateOutcomeFor(pending *appUpdatePendingInstall, current string, now time.Time) AppUpdateOutcome {
	if pending == nil {
		return AppUpdateOutcome{}
	}
	started, err := time.Parse(time.RFC3339, pending.StartedAt)
	if err != nil || now.Sub(started) > appUpdateOutcomeMaxAge {
		return AppUpdateOutcome{}
	}
	want, err := updater.ParseVersion(pending.ToVersion)
	if err != nil {
		return AppUpdateOutcome{}
	}
	running, err := updater.ParseVersion(current)
	if err != nil {
		return AppUpdateOutcome{}
	}
	outcome := AppUpdateOutcome{FromVersion: pending.FromVersion, ToVersion: pending.ToVersion, CurrentVersion: current}
	switch c := running.Compare(want); {
	case c == 0:
		outcome.Result = AppUpdateOutcomeUpdated
	case c < 0:
		outcome.Result = AppUpdateOutcomeFailed
	default:
		// An even newer version was installed some other way.
		return AppUpdateOutcome{}
	}
	return outcome
}

// removeStaleAppUpdateDownloads deletes downloaded packages for versions
// that are not newer than the running one. Newer ones may still be resumed
// or installed.
func removeStaleAppUpdateDownloads(current string) {
	running, err := updater.ParseVersion(current)
	if err != nil {
		return
	}
	root, err := appUpdateDownloadsDir()
	if err != nil {
		return
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if version, err := updater.ParseVersion(entry.Name()); err == nil && version.Compare(running) > 0 {
			continue
		}
		_ = os.RemoveAll(filepath.Join(root, entry.Name()))
	}
}
