package backend

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestDefaultOutputDirUsesPicturesOnNonWindows(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("non-Windows path policy")
	}
	t.Setenv(dataRootOverrideEnv, "")
	t.Setenv("HOME", filepath.Join(t.TempDir(), "home"))

	got, err := defaultOutputDir()
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(os.Getenv("HOME"), "Pictures", appDocumentDirName)
	if got != want {
		t.Fatalf("defaultOutputDir() = %q, want %q", got, want)
	}
}

func TestImportsDirUsesConfigRootOnNonWindows(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("non-Windows path policy")
	}
	t.Setenv(dataRootOverrideEnv, "")
	home := filepath.Join(t.TempDir(), "home")
	t.Setenv("HOME", home)

	got, err := importsDir()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(got, filepath.Join(appConfigDirName, "imports")) {
		t.Fatalf("importsDir() = %q, want suffix %q", got, filepath.Join(appConfigDirName, "imports"))
	}
	if !strings.Contains(got, home) {
		t.Fatalf("importsDir() = %q, want under test HOME %q", got, home)
	}
}

func TestDataRootOverrideRedirectsEveryDataDir(t *testing.T) {
	root := filepath.Join(t.TempDir(), "isolated")
	t.Setenv(dataRootOverrideEnv, root)

	under := func(name, path string) {
		t.Helper()
		rel, err := filepath.Rel(root, path)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			t.Fatalf("%s = %q, want it under %q", name, path, root)
		}
	}
	for name, resolve := range map[string]func() (string, error){
		"defaultOutputDir":       defaultOutputDir,
		"platformStableDataRoot": platformStableDataRoot,
		"configDataRoot":         configDataRoot,
		"importsDir":             importsDir,
		"compatibilityStatePath": compatibilityStatePath,
		"appUpdateDownloadsDir":  appUpdateDownloadsDir,
		"WindowsWebviewUserDataPath": func() (string, error) {
			if runtime.GOOS != "windows" {
				return root, nil
			}
			return WindowsWebviewUserDataPath()
		},
	} {
		got, err := resolve()
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		under(name, got)
	}
	if legacy := platformLegacyOutputRoots(); len(legacy) != 0 {
		t.Fatalf("platformLegacyOutputRoots() = %v, want none while the data root is overridden", legacy)
	}
	if legacy := platformLegacyImportDirs(); len(legacy) != 0 {
		t.Fatalf("platformLegacyImportDirs() = %v, want none while the data root is overridden", legacy)
	}
	if legacy, err := WindowsLegacyWebviewUserDataPaths(); err != nil || len(legacy) != 0 {
		t.Fatalf("WindowsLegacyWebviewUserDataPaths() = %v, %v; want none while the data root is overridden", legacy, err)
	}
}
