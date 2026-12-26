package backend

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode"
)

func scanBatchFiles(paths []string) []BatchInputImage {
	images := make([]BatchInputImage, 0, len(paths))
	for _, path := range paths {
		if _, ok := supportedBatchInputExtensions[strings.ToLower(filepath.Ext(path))]; !ok {
			continue
		}
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		cfg, err := imageConfig(path)
		if err != nil {
			continue
		}
		images = append(images, BatchInputImage{Path: path, Name: filepath.Base(path), Size: info.Size(), Width: cfg.Width, Height: cfg.Height})
	}
	return images
}

// Only initial picks create previews. Directory refreshes reuse valid assets.
func (s *Service) batchPreviews(images []BatchInputImage, create bool) {
	for i := range images[:min(6, len(images))] {
		item := &images[i]
		if item.Size <= 0 || item.Size > maxDialogReadBytes {
			continue
		}
		preview, ok := s.mediaAssetSnapshot(mediaIDForPath(item.Path))
		if ok {
			source, srcErr := os.Stat(item.Path)
			thumb, thumbErr := os.Stat(preview.PreviewPath)
			ok = srcErr == nil && thumbErr == nil && !source.ModTime().After(thumb.ModTime())
		}
		if !ok {
			if !create {
				continue
			}
			var err error
			preview, err = s.registerImportedPreview(item.Path)
			if err != nil {
				continue
			}
		}
		item.PreviewURL, item.PreviewWidth, item.PreviewHeight = preview.PreviewURL, preview.PreviewWidth, preview.PreviewHeight
	}
}

func validateBatchPrefix(prefix string) error {
	if strings.ContainsAny(prefix, `/\:*?"<>|`) || strings.IndexFunc(prefix, unicode.IsControl) >= 0 {
		return errors.New("文件名前缀不能包含路径分隔符或非法字符")
	}
	return nil
}

// SaveBatchOutput allocates the destination and writes it in a single RPC.
// Only the generated, managed image is read. The input supplies the stem.
func (s *Service) SaveBatchOutput(savedPath, sourcePath, outputDir, prefix string) (string, error) {
	if err := validateBatchPrefix(prefix); err != nil {
		return "", err
	}
	if strings.TrimSpace(sourcePath) == "" {
		return "", errors.New("源文件不能为空")
	}
	allowed, err := s.ensureManagedReadablePath(savedPath, managedImageFile)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(outputDir) == "" {
		outputDir = filepath.Dir(sourcePath)
	}
	root, err := ensureTargetDirectory(outputDir)
	if err != nil {
		return "", err
	}
	data, err := os.ReadFile(allowed)
	if err != nil {
		return "", err
	}
	// Some upstreams return a raster format other than the requested one.
	var ext string
	switch http.DetectContentType(data) {
	case "image/png":
		ext = ".png"
	case "image/jpeg":
		ext = ".jpg"
	case "image/webp":
		ext = ".webp"
	case "image/gif":
		ext = ".gif"
	default:
		if !strings.EqualFold(filepath.Ext(allowed), ".svg") {
			return "", errors.New("无法识别批处理结果图片格式")
		}
		ext = ".svg"
	}
	base := filepath.Base(sourcePath)
	stem := strings.TrimSuffix(base, filepath.Ext(base))
	return writeNewFile(filepath.Join(root, prefix+stem+ext), data)
}
