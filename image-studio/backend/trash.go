package backend

import (
	"fmt"
	"strings"
)

// TrashResult 是一个路径的处理结果。前端按 path 逐个报告失败原因。
type TrashResult struct {
	Path string `json:"path"`
	// 文件已经进系统回收站。
	OK bool `json:"ok"`
	// OK 为 false 时的原因，给用户看的短句。
	Error string `json:"error,omitempty"`
}

// 一次最多处理这么多个文件，挡住明显不对的调用。
const maxTrashBatch = 2000

// 真正调系统回收站的那一步。测试里换成假的，绝不往开发机的回收站里扔东西。
var moveToTrashFunc = moveToTrash

// MoveImagesToTrash 把这些图片移进系统回收站：Windows 的回收站、macOS 的废纸篓、
// Linux 按 freedesktop 规范的 Trash 目录。
//
// 永远不会永久删除文件：回收站用不了就报失败，文件留在原地。只处理应用托管目录里
// 的文件（输出目录和导入目录），别处的路径一律拒绝。
func (s *Service) MoveImagesToTrash(paths []string) ([]TrashResult, error) {
	if len(paths) > maxTrashBatch {
		return nil, fmt.Errorf("一次最多处理 %d 个文件", maxTrashBatch)
	}
	results := make([]TrashResult, 0, len(paths))
	seen := make(map[string]struct{}, len(paths))
	for _, raw := range paths {
		path := strings.TrimSpace(raw)
		if path == "" {
			continue
		}
		result := TrashResult{Path: raw}
		allowed, err := s.ensureManagedReadablePath(path, managedImageFile)
		if err != nil {
			result.Error = trashErrorText(err)
			results = append(results, result)
			continue
		}
		// 同一个文件在一批里出现两次：第二次已经不在原地了，不要报成失败。
		key := strings.ToLower(allowed)
		if _, ok := seen[key]; ok {
			result.OK = true
			results = append(results, result)
			continue
		}
		seen[key] = struct{}{}
		if err := moveToTrashFunc(allowed); err != nil {
			result.Error = trashErrorText(err)
			results = append(results, result)
			continue
		}
		result.OK = true
		results = append(results, result)
	}
	return results, nil
}

func trashErrorText(err error) string {
	if err == nil {
		return ""
	}
	text := strings.TrimSpace(err.Error())
	if text == "" {
		return "移到回收站失败"
	}
	return text
}
