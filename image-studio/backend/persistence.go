package backend

import (
	"os"
	"path/filepath"
	"strings"
)

// dataRootOverrideEnv points every app data directory at one folder: the
// output root, imports, compat state, update caches and, on Windows, the
// WebView2 profile. Tests set it so they never touch the real Documents or
// registry data, and an isolated manual run can use it the same way. While it
// is set nothing is written to the registry and no legacy folders are used.
const dataRootOverrideEnv = "IMAGE_STUDIO_DATA_ROOT"

func dataRootOverride() string {
	root := strings.TrimSpace(os.Getenv(dataRootOverrideEnv))
	if root == "" {
		return ""
	}
	if abs, err := filepath.Abs(root); err == nil {
		return abs
	}
	return root
}

func portableFallbackDir() string {
	return filepath.Join(".", "image-studio-output")
}

func documentsDataRoot() (string, error) {
	docs, err := defaultDocumentsDir()
	if err != nil {
		return portableFallbackDir(), nil
	}
	return filepath.Join(docs, appDocumentDirName), nil
}

func configDataRoot() (string, error) {
	if root := dataRootOverride(); root != "" {
		return root, nil
	}
	cfg, err := os.UserConfigDir()
	if err != nil {
		return portableFallbackDir(), nil
	}
	return filepath.Join(cfg, appConfigDirName), nil
}

// defaultOutputDir returns the output root, without the images/log subdirs.
//
// Windows stores generated artifacts under the user's Documents folder. The
// WebView2 profile is anchored to the same root, so renaming the executable
// does not move IndexedDB/localStorage-backed history.
func defaultOutputDir() (string, error) {
	return platformDefaultOutputDir()
}

// importsDir holds dropped/pasted source files plus rotate/flip/crop
// derivatives. It intentionally shares the stable app data root with history.
func importsDir() (string, error) {
	root, err := platformStableDataRoot()
	if err != nil {
		return filepath.Join(portableFallbackDir(), "imports"), nil
	}
	return filepath.Join(root, "imports"), nil
}
