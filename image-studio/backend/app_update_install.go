package backend

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"

	"image-studio/shared/updater"
)

const appUpdateQuitDelay = 600 * time.Millisecond

var (
	// errAppUpdatePackageChanged means the downloaded package no longer
	// matches the manifest and has to be downloaded again.
	errAppUpdatePackageChanged = errors.New("更新包已损坏，请重新下载")
	errAppUpdateUnsupported    = errors.New("当前安装方式不支持应用内安装，请前往下载页更新")

	// Replaced in tests.
	installAppUpdatePackage = platformInstallAppUpdatePackage
	appUpdateQuit           = func(ctx context.Context) { runtime.Quit(ctx) }
)

// appUpdateError pairs a message for the user with the underlying cause.
type appUpdateError struct {
	message string
	cause   error
}

func newAppUpdateError(message string, cause error) error {
	return &appUpdateError{message: message, cause: cause}
}

func (e *appUpdateError) Error() string {
	if e.cause == nil {
		return e.message
	}
	return e.message + "：" + e.cause.Error()
}

func (e *appUpdateError) Unwrap() error { return e.cause }

// appUpdateErrorMessage is the short message shown in the update dialog.
func appUpdateErrorMessage(err error) string {
	var updateErr *appUpdateError
	if errors.As(err, &updateErr) {
		return updateErr.message
	}
	if errors.Is(err, errAppUpdatePackageChanged) {
		return errAppUpdatePackageChanged.Error()
	}
	if errors.Is(err, errAppUpdateUnsupported) {
		return errAppUpdateUnsupported.Error()
	}
	return "安装更新失败"
}

// InstallAppUpdate hands the downloaded update to the installer for this
// install kind. On success the app quits shortly afterwards so the update
// can replace it and start the new version.
func (s *Service) InstallAppUpdate() error {
	m := &s.appUpdates
	m.mu.Lock()
	if m.status.Phase != AppUpdatePhaseReady || m.packagePath == "" || m.offer == nil {
		m.mu.Unlock()
		return errors.New("更新包还没有下载完成")
	}
	offer, pkg := m.offer, m.packagePath
	m.status = AppUpdateStatus{Phase: AppUpdatePhaseInstalling, Version: offer.version, Received: offer.file.Size, Total: offer.file.Size}
	status := m.status
	m.mu.Unlock()
	s.emitAppUpdateStatus(status)

	err := installDownloadedAppUpdate(offer, pkg)
	if err == nil {
		// Stay "installing" until the app quits.
		s.quitForAppUpdate()
		return nil
	}
	m.mu.Lock()
	if errors.Is(err, errAppUpdatePackageChanged) {
		m.packagePath = ""
		m.status = AppUpdateStatus{Phase: AppUpdatePhaseError, Version: offer.version, Error: errAppUpdatePackageChanged.Error(), Detail: err.Error()}
	} else {
		m.status = AppUpdateStatus{
			Phase:    AppUpdatePhaseReady,
			Version:  offer.version,
			Received: offer.file.Size,
			Total:    offer.file.Size,
			Error:    appUpdateErrorMessage(err),
			Detail:   err.Error(),
		}
	}
	status = m.status
	m.mu.Unlock()
	s.emitAppUpdateStatus(status)
	return errors.New(status.Error)
}

func installDownloadedAppUpdate(offer *appUpdateOffer, pkg string) error {
	if err := verifyAppUpdatePackage(pkg, offer.file); err != nil {
		return err
	}
	// Record the attempt first: on success this process quits right away,
	// and the next launch reports whether the new version is running.
	_ = updateAppUpdateState(func(state *appUpdateState) {
		state.Pending = &appUpdatePendingInstall{
			FromVersion: offer.currentVersion,
			ToVersion:   offer.version,
			Kind:        string(offer.kind),
			StartedAt:   time.Now().UTC().Format(time.RFC3339),
		}
	})
	if err := installAppUpdatePackage(offer, pkg); err != nil {
		_ = updateAppUpdateState(func(state *appUpdateState) { state.Pending = nil })
		return err
	}
	return nil
}

// verifyAppUpdatePackage re-checks the package right before it is used, in
// case the file changed after the download finished.
func verifyAppUpdatePackage(pkg string, file updater.File) error {
	f, err := os.Open(pkg)
	if err != nil {
		return fmt.Errorf("%w: %v", errAppUpdatePackageChanged, err)
	}
	defer f.Close()
	return verifyAppUpdatePackageContent(f, file)
}

// verifyAppUpdatePackageContent checks the size and SHA-256 of a package
// read from r.
func verifyAppUpdatePackageContent(r io.Reader, file updater.File) error {
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(r, file.Size+1))
	if err != nil {
		return fmt.Errorf("%w: %v", errAppUpdatePackageChanged, err)
	}
	if n != file.Size {
		return fmt.Errorf("%w: size %d, want %d", errAppUpdatePackageChanged, n, file.Size)
	}
	if sum := hex.EncodeToString(h.Sum(nil)); sum != file.SHA256 {
		return fmt.Errorf("%w: sha256 %s, want %s", errAppUpdatePackageChanged, sum, file.SHA256)
	}
	return nil
}

func (s *Service) quitForAppUpdate() {
	ctx := s.ctx
	if ctx == nil {
		return
	}
	go func() {
		// Give the dialog a moment to show that the update is installing.
		time.Sleep(appUpdateQuitDelay)
		appUpdateQuit(ctx)
	}()
}

// replaceRunningExecutable puts pkg in place of the running executable exe.
// Windows lets a running executable be renamed but not overwritten, so the
// current file moves aside to exe.old first; the updated app deletes it
// after the old process has exited (see removeAppUpdateLeftovers). Any
// failure leaves the original executable in place.
func replaceRunningExecutable(exe, pkg string) error {
	staged := exe + ".new"
	backup := exe + ".old"
	_ = os.Remove(staged)
	if err := copyFileSynced(pkg, staged, 0o755); err != nil {
		_ = os.Remove(staged)
		return newAppUpdateError("无法写入程序所在的文件夹", err)
	}
	if err := os.Remove(backup); err != nil && !errors.Is(err, os.ErrNotExist) {
		// A backup from an earlier update may still be in use.
		backup = fmt.Sprintf("%s.old-%d", exe, time.Now().UnixNano())
	}
	if err := os.Rename(exe, backup); err != nil {
		_ = os.Remove(staged)
		return newAppUpdateError("无法替换正在运行的程序", err)
	}
	if err := os.Rename(staged, exe); err != nil {
		if restoreErr := os.Rename(backup, exe); restoreErr != nil {
			return newAppUpdateError("替换程序失败，原程序也没能恢复，请重新下载安装", fmt.Errorf("%v; restore: %v", err, restoreErr))
		}
		_ = os.Remove(staged)
		return newAppUpdateError("无法替换正在运行的程序", err)
	}
	return nil
}

func copyFileSynced(src, dst string, mode os.FileMode) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Sync(); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}
