package backend

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/yuanhua/image-gptcodex/pkg/client"
)

// ImportImageFromB64 persists a base64-encoded image (PNG/JPEG/WebP/GIF/SVG) into the
// imports directory and returns its absolute path. The legacy imageB64 field is
// intentionally left empty on Wails so imported files do not stay duplicated in
// frontend state.
//
// Used by:
//   - drag-and-drop / paste flows (App.tsx) — the file becomes a real edit source
//   - rotate / flip / crop derivatives (imageops.go) — they share the same destination
//
// suggestedName is sanitised; if empty, a timestamped name is generated.
func (s *Service) ImportImageFromB64(imageB64, suggestedName string) (ImportedImage, error) {
	if strings.TrimSpace(imageB64) == "" {
		return ImportedImage{}, errors.New("imageB64 is empty")
	}
	data, err := base64.StdEncoding.DecodeString(imageB64)
	if err != nil {
		return ImportedImage{}, fmt.Errorf("decode base64: %w", err)
	}
	if len(data) > client.MaxInputImageBytes {
		return ImportedImage{}, fmt.Errorf("图片超过 50MB,请换一张更小的图片")
	}

	dir, err := importsDir()
	if err != nil {
		return ImportedImage{}, err
	}
	if err := os.MkdirAll(dir, secureDirMode); err != nil {
		return ImportedImage{}, err
	}

	ext := guessExt(suggestedName, data)
	name := time.Now().Format("20060102-150405") + "-" + sanitiseName(suggestedName) + ext
	full := filepath.Join(dir, name)
	if err := os.WriteFile(full, data, secureFileMode); err != nil {
		return ImportedImage{}, fmt.Errorf("write import file: %w", err)
	}
	return ImportedImage{Path: full}, nil
}

// adoptPickedImage keeps a source image picked in the file dialog readable
// later. History records the paths a job used, and the detail view can only
// preview or save files inside the managed folders, so a file from anywhere
// else is copied into imports first, as drag-and-drop and paste already do.
// The copy is named after the original file plus a content hash, so picking
// the same file again reuses it instead of piling up duplicates. Files that
// already sit in the managed folders are used where they are.
func (s *Service) adoptPickedImage(path string) (string, error) {
	if allowed, err := s.ensureManagedReadablePath(path, managedImageFile); err == nil {
		return allowed, nil
	}
	info, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() || info.Size() <= 0 {
		return "", errors.New("不是有效的图片文件")
	}
	if info.Size() > maxDialogReadBytes {
		return "", fmt.Errorf("图片超过 %dMB", maxDialogReadBytes/(1024*1024))
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	base := filepath.Base(path)
	ext := guessExt(base, data)
	if ext == ".png" && !hasPNGSignature(data) {
		// guessExt falls back to .png for bytes it cannot place. Leave such a
		// file where it is rather than copy it under the wrong extension.
		return "", errors.New("无法识别的图片格式")
	}
	dir, err := importsDir()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(dir, secureDirMode); err != nil {
		return "", err
	}
	sum := sha256.Sum256(data)
	full := filepath.Join(dir, sanitiseName(base)+"-"+hex.EncodeToString(sum[:6])+ext)
	if existing, statErr := os.Stat(full); statErr != nil || !existing.Mode().IsRegular() || existing.Size() != int64(len(data)) {
		// Write next to the target and rename, so a failed write never leaves
		// a half-written file under the name later picks would reuse.
		tmp, err := os.CreateTemp(dir, ".pick-*")
		if err != nil {
			return "", err
		}
		tmpPath := tmp.Name()
		_, writeErr := tmp.Write(data)
		if closeErr := tmp.Close(); writeErr == nil {
			writeErr = closeErr
		}
		if writeErr == nil {
			writeErr = os.Chmod(tmpPath, secureFileMode)
		}
		if writeErr == nil {
			writeErr = os.Rename(tmpPath, full)
		}
		if writeErr != nil {
			_ = os.Remove(tmpPath)
			return "", fmt.Errorf("write import file: %w", writeErr)
		}
	}
	return s.ensureManagedReadablePath(full, managedImageFile)
}

func hasPNGSignature(data []byte) bool {
	return len(data) >= 8 && data[0] == 0x89 && data[1] == 'P' && data[2] == 'N' && data[3] == 'G'
}

// sanitiseName produces a filename-safe stem from a user-supplied filename.
// Keeps ASCII alnum, dash, underscore, and CJK; collapses everything else to "-".
// Truncates by rune count (not byte count) so CJK isn't split mid-character.
func sanitiseName(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "import"
	}
	if dot := strings.LastIndex(s, "."); dot > 0 {
		s = s[:dot] // drop extension; guessExt will pick a real one
	}
	var b strings.Builder
	for _, r := range s {
		switch {
		case (r >= 'a' && r <= 'z'), (r >= 'A' && r <= 'Z'), (r >= '0' && r <= '9'), r == '-', r == '_':
			b.WriteRune(r)
		case r >= 0x4e00 && r <= 0x9fff: // CJK Unified Ideographs
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	out := b.String()
	if len(out) > 40 {
		runes := []rune(out)
		if len(runes) > 40 {
			out = string(runes[:40])
		}
	}
	if out == "" {
		return "import"
	}
	return strings.Trim(out, "-")
}

// guessExt sniffs magic bytes first, then falls back to the suggested
// filename's extension if it's one of the supported image types.
func guessExt(name string, data []byte) string {
	if len(data) >= 8 && data[0] == 0x89 && data[1] == 'P' && data[2] == 'N' && data[3] == 'G' {
		return ".png"
	}
	if len(data) >= 3 && data[0] == 0xff && data[1] == 0xd8 && data[2] == 0xff {
		return ".jpg"
	}
	if len(data) >= 12 && string(data[0:4]) == "RIFF" && string(data[8:12]) == "WEBP" {
		return ".webp"
	}
	if len(data) >= 6 && (string(data[:6]) == "GIF87a" || string(data[:6]) == "GIF89a") {
		return ".gif"
	}
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) > 0 {
		lower := strings.ToLower(string(trimmed))
		if strings.Contains(lower, "<svg") && strings.Contains(lower, ">") {
			return ".svg"
		}
	}
	if dot := strings.LastIndex(name, "."); dot > 0 {
		ext := strings.ToLower(name[dot:])
		if _, ok := client.SupportedImageMime[ext]; ok {
			return ext
		}
	}
	return ".png"
}
