package backend

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode"
)

// RevealFile shows a saved image in the system file manager with the file
// selected (Explorer on Windows, Finder on macOS). Other systems open the
// folder that contains it. The frontend calls it from「在文件夹中显示」.
func (s *Service) RevealFile(path string) error {
	target, err := revealTarget(path)
	if err != nil {
		return err
	}
	return revealInFileManager(target)
}

// revealTarget checks a path before it is handed to the file manager. It must
// be absolute and exist. Quotes and control characters are rejected because
// the Windows command line for Explorer is built by hand.
func revealTarget(path string) (string, error) {
	if strings.TrimSpace(path) == "" {
		return "", errors.New("path is empty")
	}
	if strings.ContainsRune(path, '"') || strings.IndexFunc(path, unicode.IsControl) >= 0 {
		return "", errors.New("invalid path")
	}
	if !filepath.IsAbs(path) {
		return "", errors.New("path must be absolute")
	}
	cleaned := filepath.Clean(path)
	if _, err := os.Stat(cleaned); err != nil {
		return "", fmt.Errorf("文件不存在或无法访问:%w", err)
	}
	return cleaned, nil
}
