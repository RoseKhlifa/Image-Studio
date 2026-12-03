package backend

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"

	"image-studio/shared/updater"
)

const (
	// appUpdateStatusEvent carries AppUpdateStatus to the frontend.
	appUpdateStatusEvent = "app-update:status"

	AppUpdatePhaseIdle        = "idle"
	AppUpdatePhaseDownloading = "downloading"
	AppUpdatePhaseReady       = "ready"
	AppUpdatePhaseInstalling  = "installing"
	AppUpdatePhaseError       = "error"

	appUpdateDownloadsDirName = "updates"
	appUpdateStallTimeout     = 30 * time.Second
	appUpdateProgressInterval = 250 * time.Millisecond
	appUpdateCancelWait       = 5 * time.Second
)

// AppUpdateStatus is the in-app update state shown by the update dialog.
type AppUpdateStatus struct {
	Phase    string `json:"phase"`
	Version  string `json:"version,omitempty"`
	Received int64  `json:"received"`
	Total    int64  `json:"total"`
	// Error is a short message for the user; Detail keeps the underlying
	// error for troubleshooting.
	Error  string `json:"error,omitempty"`
	Detail string `json:"detail,omitempty"`
}

// appUpdateOffer is the in-app installable update from the last check.
type appUpdateOffer struct {
	currentVersion string
	version        string
	kind           updater.InstallKind
	file           updater.File
	urls           []string
}

// appUpdateManager tracks one update download at a time. Its zero value is
// ready to use.
type appUpdateManager struct {
	mu          sync.Mutex
	offer       *appUpdateOffer
	status      AppUpdateStatus
	cancel      context.CancelFunc
	done        chan struct{}
	packagePath string
}

// appUpdateDownloadsDir is replaced in tests.
var appUpdateDownloadsDir = func() (string, error) {
	if root := dataRootOverride(); root != "" {
		return filepath.Join(root, appUpdateDownloadsDirName), nil
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		if cache, err = configDataRoot(); err != nil {
			return "", err
		}
		return filepath.Join(cache, appUpdateDownloadsDirName), nil
	}
	return filepath.Join(cache, appConfigDirName, appUpdateDownloadsDirName), nil
}

// rememberOffer stores what the latest check offered. A running download or
// install is left alone, and a downloaded update is only replaced by a
// different version, so a later automatic check held back by a staged
// rollout cannot throw away what the user already downloaded.
func (s *Service) rememberAppUpdateOffer(offer *appUpdateOffer) {
	m := &s.appUpdates
	m.mu.Lock()
	changed := false
	switch m.status.Phase {
	case AppUpdatePhaseDownloading, AppUpdatePhaseInstalling:
	case AppUpdatePhaseReady:
		if offer != nil && (m.offer == nil || offer.version != m.offer.version) {
			m.offer, m.packagePath = offer, ""
			m.status, changed = AppUpdateStatus{Phase: AppUpdatePhaseIdle}, true
		}
	default:
		m.offer = offer
		if m.status.Phase == AppUpdatePhaseError {
			m.status, changed = AppUpdateStatus{Phase: AppUpdatePhaseIdle}, true
		}
	}
	status := m.status
	m.mu.Unlock()
	if changed {
		s.emitAppUpdateStatus(status)
	}
}

// GetAppUpdateStatus returns the current in-app update state.
func (s *Service) GetAppUpdateStatus() AppUpdateStatus {
	m := &s.appUpdates
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.statusLocked()
}

func (m *appUpdateManager) statusLocked() AppUpdateStatus {
	status := m.status
	if status.Phase == "" {
		status.Phase = AppUpdatePhaseIdle
	}
	return status
}

// StartAppUpdate downloads the update offered by the last check in the
// background. Progress and the outcome arrive on the app-update:status
// event; calling it again while busy just returns the current state.
func (s *Service) StartAppUpdate() (AppUpdateStatus, error) {
	m := &s.appUpdates
	m.mu.Lock()
	switch m.status.Phase {
	case AppUpdatePhaseDownloading, AppUpdatePhaseReady, AppUpdatePhaseInstalling:
		status := m.status
		m.mu.Unlock()
		return status, nil
	}
	offer := m.offer
	if offer == nil {
		status := m.statusLocked()
		m.mu.Unlock()
		return status, errors.New("没有可以安装的更新，请重新检查更新")
	}
	dest, err := prepareAppUpdatePackagePath(offer)
	if err != nil {
		status := m.statusLocked()
		m.mu.Unlock()
		return status, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	m.cancel, m.done = cancel, make(chan struct{})
	m.status = AppUpdateStatus{Phase: AppUpdatePhaseDownloading, Version: offer.version, Total: offer.file.Size}
	status, done := m.status, m.done
	m.mu.Unlock()

	s.emitAppUpdateStatus(status)
	go s.downloadAppUpdate(ctx, offer, dest, done)
	return status, nil
}

func (s *Service) downloadAppUpdate(ctx context.Context, offer *appUpdateOffer, dest string, done chan struct{}) {
	defer close(done)
	m := &s.appUpdates
	downloader := &updater.Downloader{
		Client:           newAppUpdateHTTPClient(0),
		UserAgent:        appUpdateUserAgent(offer.currentVersion),
		StallTimeout:     appUpdateStallTimeout,
		ProgressInterval: appUpdateProgressInterval,
		OnProgress: func(p updater.DownloadProgress) {
			m.mu.Lock()
			if m.status.Phase != AppUpdatePhaseDownloading {
				m.mu.Unlock()
				return
			}
			m.status.Received, m.status.Total = p.Received, p.Total
			status := m.status
			m.mu.Unlock()
			s.emitAppUpdateStatus(status)
		},
	}
	err := downloader.Download(ctx, updater.DownloadRequest{
		URLs:   offer.urls,
		Size:   offer.file.Size,
		SHA256: offer.file.SHA256,
		Dest:   dest,
	})

	m.mu.Lock()
	m.cancel = nil
	switch {
	case ctx.Err() != nil:
		// Cancelled: the .part file stays so the next attempt resumes.
		m.status = AppUpdateStatus{Phase: AppUpdatePhaseIdle}
	case err != nil:
		m.status = AppUpdateStatus{
			Phase:   AppUpdatePhaseError,
			Version: offer.version,
			Error:   describeAppUpdateDownloadError(err),
			Detail:  err.Error(),
		}
	default:
		m.packagePath = dest
		m.status = AppUpdateStatus{Phase: AppUpdatePhaseReady, Version: offer.version, Received: offer.file.Size, Total: offer.file.Size}
	}
	status := m.status
	m.mu.Unlock()
	s.emitAppUpdateStatus(status)
}

// CancelAppUpdate stops a running download and waits briefly for it to
// wind down. Downloaded bytes are kept for the next attempt.
func (s *Service) CancelAppUpdate() AppUpdateStatus {
	m := &s.appUpdates
	m.mu.Lock()
	cancel, done := m.cancel, m.done
	m.mu.Unlock()
	if cancel != nil {
		cancel()
		select {
		case <-done:
		case <-time.After(appUpdateCancelWait):
		}
	}
	return s.GetAppUpdateStatus()
}

func describeAppUpdateDownloadError(err error) string {
	if errors.Is(err, updater.ErrChecksumMismatch) {
		return "更新包校验失败，请稍后重试"
	}
	return "下载更新失败，请检查网络后重试"
}

// prepareAppUpdatePackagePath returns where the offered package is saved
// and removes packages left over from other versions.
func prepareAppUpdatePackagePath(offer *appUpdateOffer) (string, error) {
	root, err := appUpdateDownloadsDir()
	if err != nil {
		return "", err
	}
	if entries, err := os.ReadDir(root); err == nil {
		for _, entry := range entries {
			if entry.Name() != offer.version {
				_ = os.RemoveAll(filepath.Join(root, entry.Name()))
			}
		}
	}
	dir := filepath.Join(root, offer.version)
	if err := os.MkdirAll(dir, secureDirMode); err != nil {
		return "", err
	}
	// The manifest only allows plain file names, never paths.
	return filepath.Join(dir, offer.file.Name), nil
}

func (s *Service) emitAppUpdateStatus(status AppUpdateStatus) {
	if s.ctx == nil {
		return
	}
	runtime.EventsEmit(s.ctx, appUpdateStatusEvent, status)
}
