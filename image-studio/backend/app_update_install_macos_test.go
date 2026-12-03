package backend

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// writeTestBundle creates a minimal app bundle whose executable holds content.
func writeTestBundle(t *testing.T, bundle, content string) {
	t.Helper()
	macOS := filepath.Join(bundle, "Contents", "MacOS")
	if err := os.MkdirAll(macOS, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bundle, "Contents", "Info.plist"), []byte("<plist/>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(macOS, "image-studio"), []byte(content), 0o755); err != nil {
		t.Fatal(err)
	}
}

func bundleExecutable(bundle string) string {
	return filepath.Join(bundle, "Contents", "MacOS", "image-studio")
}

// assertNoStaging fails if an update left staging folders in dir.
func assertNoStaging(t *testing.T, dir string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), appUpdateStagingPrefix) {
			t.Fatalf("staging left behind: %s", entry.Name())
		}
	}
}

func TestInstallMacOSBundleReplacesTheApp(t *testing.T) {
	dir := t.TempDir()
	// The user renamed the app; the update keeps that name.
	bundle := filepath.Join(dir, "My Image Studio.app")
	writeTestBundle(t, bundle, "old version")

	err := installMacOSBundle("update.zip", bundle, func(pkg, staging string) error {
		if pkg != "update.zip" || filepath.Dir(staging) != dir {
			t.Fatalf("extract(%q, %q)", pkg, staging)
		}
		writeTestBundle(t, filepath.Join(staging, "Image Studio.app"), "new version")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	assertFileContent(t, bundleExecutable(bundle), "new version")
	assertFileContent(t, bundleExecutable(macOSBundleBackupPath(bundle)), "old version")
	assertNoStaging(t, dir)
}

func TestInstallMacOSBundleKeepsTheAppWhenTheArchiveIsBad(t *testing.T) {
	for name, extract := range map[string]func(t *testing.T, dir string) error{
		"extract fails": func(*testing.T, string) error { return errors.New("ditto failed") },
		"no app":        func(*testing.T, string) error { return nil },
		"two apps": func(t *testing.T, dir string) error {
			writeTestBundle(t, filepath.Join(dir, "A.app"), "a")
			writeTestBundle(t, filepath.Join(dir, "B.app"), "b")
			return nil
		},
		"no Info.plist": func(t *testing.T, dir string) error {
			bundle := filepath.Join(dir, "Image Studio.app")
			writeTestBundle(t, bundle, "new version")
			return os.Remove(filepath.Join(bundle, "Contents", "Info.plist"))
		},
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			bundle := filepath.Join(dir, "Image Studio.app")
			writeTestBundle(t, bundle, "old version")
			err := installMacOSBundle("update.zip", bundle, func(_, staging string) error { return extract(t, staging) })
			if err == nil {
				t.Fatal("a bad archive must not be installed")
			}
			assertFileContent(t, bundleExecutable(bundle), "old version")
			if _, err := os.Stat(macOSBundleBackupPath(bundle)); !os.IsNotExist(err) {
				t.Fatal("nothing should have been moved aside")
			}
			assertNoStaging(t, dir)
		})
	}
}

func TestInstallMacOSBundleReplacesAnOlderBackup(t *testing.T) {
	dir := t.TempDir()
	bundle := filepath.Join(dir, "Image Studio.app")
	writeTestBundle(t, bundle, "old version")
	writeTestBundle(t, macOSBundleBackupPath(bundle), "older version")

	err := installMacOSBundle("update.zip", bundle, func(_, staging string) error {
		writeTestBundle(t, filepath.Join(staging, "Image Studio.app"), "new version")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	assertFileContent(t, bundleExecutable(bundle), "new version")
	assertFileContent(t, bundleExecutable(macOSBundleBackupPath(bundle)), "old version")
}

func TestRemoveMacOSBundleBackups(t *testing.T) {
	dir := t.TempDir()
	bundle := filepath.Join(dir, "Image Studio.app")
	backup := macOSBundleBackupPath(bundle)
	for _, b := range []string{bundle, backup, backup + "-123", filepath.Join(dir, "Other.app")} {
		writeTestBundle(t, b, "x")
	}
	removeMacOSBundleBackups(bundle)
	for _, gone := range []string{backup, backup + "-123"} {
		if _, err := os.Stat(gone); !os.IsNotExist(err) {
			t.Fatalf("%s was not removed", gone)
		}
	}
	for _, kept := range []string{bundle, filepath.Join(dir, "Other.app")} {
		if _, err := os.Stat(kept); err != nil {
			t.Fatalf("%s must stay: %v", kept, err)
		}
	}
}
