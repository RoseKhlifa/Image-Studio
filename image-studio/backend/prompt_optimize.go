package backend

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/yuanhua/image-gptcodex/pkg/client"
)

type responseText struct {
	Output []struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	} `json:"output"`
	OutputText string `json:"output_text"`
	Error      *struct {
		Message string `json:"message"`
	} `json:"error"`
	Message string `json:"message"`
}

// prepareUploadSourcePaths flattens transparent PNG sources onto white
// backgrounds before upload so the upstream model sees the actual content.
// It returns the possibly rewritten paths plus a cleanup function for any temp
// files that were created.
func prepareUploadSourcePaths(paths []string) ([]string, func(), error) {
	out := make([]string, 0, len(paths))
	tmpFiles := make([]string, 0, len(paths))
	cleanup := func() {
		for _, p := range tmpFiles {
			_ = os.Remove(p)
		}
	}

	for _, rawPath := range paths {
		path := strings.TrimSpace(rawPath)
		if path == "" {
			continue
		}
		rewrite, tmp, err := flattenTransparentImage(path)
		if err != nil {
			cleanup()
			return nil, nil, err
		}
		if tmp != "" {
			tmpFiles = append(tmpFiles, tmp)
		}
		out = append(out, rewrite)
	}

	return out, cleanup, nil
}

func flattenTransparentImage(path string) (string, string, error) {
	ext := strings.ToLower(filepath.Ext(path))
	if ext != ".png" {
		return path, "", nil
	}

	f, err := os.Open(path)
	if err != nil {
		return "", "", err
	}
	defer f.Close()

	src, _, err := image.Decode(f)
	if err != nil {
		return path, "", nil
	}
	if !imageHasTransparency(src) {
		return path, "", nil
	}

	// PNG references with transparency tend to be the problematic case in
	// issue #3, so always flatten them before upload.
	bounds := src.Bounds()
	dst := image.NewRGBA(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
	draw.Draw(dst, dst.Bounds(), &image.Uniform{C: color.White}, image.Point{}, draw.Src)
	draw.Draw(dst, dst.Bounds(), src, bounds.Min, draw.Over)

	tmp, err := os.CreateTemp("", "image-studio-flat-*.png")
	if err != nil {
		return "", "", err
	}
	if err := png.Encode(tmp, dst); err != nil {
		tmp.Close()
		_ = os.Remove(tmp.Name())
		return "", "", err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmp.Name())
		return "", "", err
	}
	return tmp.Name(), tmp.Name(), nil
}

func imageHasTransparency(src image.Image) bool {
	b := src.Bounds()
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			_, _, _, a := src.At(x, y).RGBA()
			if a != 0xffff {
				return true
			}
		}
	}
	return false
}

// 提示词任务：默认的「优化」会改写扩写，「直译」只翻译、不扩写。
const (
	promptTaskOptimize  = "optimize"
	promptTaskTranslate = "translate"
)

const promptOptimizeInstruction = "Rewrite the user's image prompt into a clearer, more detailed prompt for image generation. Keep the meaning, preserve the requested subject, and only return the improved prompt text. Do not add explanations, labels, markdown, or quotes."

const promptDescribeInstruction = "Analyze the attached image and reconstruct a detailed image-generation prompt that could reproduce it. Describe the subject, composition, perspective, lighting, colors, materials, environment, and visual style. Return the prompt in Simplified Chinese. Only return the prompt text; do not add explanations, labels, markdown, or quotes."

// 直译的硬规则：忠实、不扩写，专有名词 / 数字 / 参数 / {A|B} 变量 / 换行原样保留。
const promptTranslateRules = " Translate literally and faithfully: do not expand, rewrite, embellish, summarize, explain, or add anything that is not in the original. Keep proper nouns, product and model names, numbers, units, parameters, file paths, and placeholder syntax such as {A|B} exactly as written. Preserve the original line breaks, blank lines, and list markers. Return only the translation, with no quotes, labels, markdown, or commentary."

// isTranslateTask 只认「直译」，其他值（含空字符串）都按默认的优化处理。
func isTranslateTask(task string) bool {
	return strings.ToLower(strings.TrimSpace(task)) == promptTaskTranslate
}

// promptTranslateTargetName 把前端传来的目标语言换成给上游看的语言名。
// 认不出来就返回空串，由指令让模型自己按内容定方向。
func promptTranslateTargetName(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "en", "en-us", "english":
		return "English"
	case "zh", "zh-cn", "zh-hans", "chinese", "simplified chinese":
		return "Simplified Chinese"
	}
	return ""
}

// promptInstructionFor 按任务和模式选上游指令，以及跟着发的那条用户消息。
// task 留空或认不出来时一律走优化，默认行为一点都不变。
func promptInstructionFor(task, mode, targetLanguage, prompt string) (string, string) {
	trimmedPrompt := strings.TrimSpace(prompt)
	if isTranslateTask(task) {
		into := "into English if it is mostly Chinese, otherwise into Simplified Chinese"
		if target := promptTranslateTargetName(targetLanguage); target != "" {
			into = "into " + target
		}
		return "Translate the user's text " + into + "." + promptTranslateRules,
			fmt.Sprintf("Text to translate:\n%s", trimmedPrompt)
	}
	if strings.TrimSpace(mode) == "describe" {
		return promptDescribeInstruction, "为所附图片反推一段可用于重新生成相似画面的完整提示词。"
	}
	instruction := promptOptimizeInstruction
	if strings.TrimSpace(mode) == "edit" {
		instruction += " Treat any attached images as reference context and preserve edit intent."
	}
	return instruction, fmt.Sprintf("Original prompt:\n%s", trimmedPrompt)
}

func optimizePromptWithLLM(
	ctx context.Context,
	baseURL, apiKey, textModelID, mode, prompt, task, targetLanguage string,
	sourcePaths []string,
	proxyConfig client.ProxyConfig,
	allowInsecureConnection bool,
	custom ...client.CustomHeader,
) (string, error) {
	operation := strings.TrimSpace(mode)
	isDescribe := operation == "describe" && !isTranslateTask(task)
	if !isDescribe && strings.TrimSpace(prompt) == "" {
		return "", errors.New("提示词不能为空")
	}
	if isDescribe && len(sourcePaths) == 0 {
		return "", errors.New("图片反推必须提供画布图片")
	}
	baseURL = strings.TrimSpace(baseURL)
	if baseURL == "" {
		return "", errors.New("未配置上游 BASE_URL")
	}
	apiKey = strings.TrimSpace(apiKey)
	if apiKey == "" {
		return "", errors.New("API Key 不能为空")
	}
	textModelID = strings.TrimSpace(textModelID)
	if textModelID == "" {
		textModelID = client.TextModel
	}

	instruction, inputText := promptInstructionFor(task, mode, targetLanguage, prompt)

	content := []map[string]any{
		{
			"type": "input_text",
			"text": inputText,
		},
	}
	for _, p := range sourcePaths {
		dataURL, err := client.ImageFileToDataURL(p)
		if err != nil {
			return "", err
		}
		content = append(content, map[string]any{
			"type":      "input_image",
			"image_url": dataURL,
		})
	}

	payload := map[string]any{
		"model":        textModelID,
		"instructions": instruction,
		"input": []map[string]any{
			{
				"role":    "user",
				"content": content,
			},
		},
		"reasoning": map[string]any{"effort": "low"},
		"store":     false,
	}

	body, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("marshal prompt optimization payload: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(baseURL, "/")+"/v1/responses", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)
	req.Header.Set("User-Agent", client.UserAgent())

	transport, err := client.NewHTTPTransportWithSecurity(proxyConfig, allowInsecureConnection)
	if err != nil {
		return "", err
	}
	httpClient := &http.Client{Timeout: 3 * time.Minute, Transport: transport}
	resp, err := client.DoUpstream(httpClient, req, custom)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	if resp.StatusCode/100 != 2 {
		if msg := extractResponseErrorMessage(raw); msg != "" {
			return "", fmt.Errorf("上游返回 %d:%s", resp.StatusCode, client.MaskHeaders(msg, custom))
		}
		return "", fmt.Errorf("上游返回 HTTP %d", resp.StatusCode)
	}

	text := extractResponseText(raw)
	text = strings.TrimSpace(text)
	if text == "" {
		return "", errors.New("上游没有返回可用的优化结果")
	}
	return text, nil
}

func extractResponseText(raw []byte) string {
	var parsed responseText
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return ""
	}
	if s := strings.TrimSpace(parsed.OutputText); s != "" {
		return s
	}
	for _, out := range parsed.Output {
		for _, content := range out.Content {
			if content.Type == "output_text" && strings.TrimSpace(content.Text) != "" {
				return content.Text
			}
		}
	}
	return ""
}

func extractResponseErrorMessage(raw []byte) string {
	var parsed responseText
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return strings.TrimSpace(string(raw))
	}
	if parsed.Error != nil && strings.TrimSpace(parsed.Error.Message) != "" {
		return parsed.Error.Message
	}
	if msg := strings.TrimSpace(parsed.Message); msg != "" {
		return msg
	}
	if s := strings.TrimSpace(string(raw)); s != "" {
		return s
	}
	return ""
}
