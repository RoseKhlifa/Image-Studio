package backend

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"strings"

	"github.com/yuanhua/image-gptcodex/pkg/client"
)

// 关键字：图里这段参数用它标记。
const embeddedParamsKeyword = "image-studio"

// 参数格式的版本号。以后字段改了就往上加，老图按版本认。
const embeddedParamsVersion = 1

const (
	// PNG 文件签名，固定 8 个字节。
	pngSignature = "\x89PNG\r\n\x1a\n"
	// 块类型 iTXt：存 UTF-8 文本。首字母小写表示辅助块，不认识它的程序直接跳过。
	pngTextChunkType = "iTXt"
	// 按规范，块长度字段最大就是 2^31-1。
	maxPNGChunkSize = 0x7FFFFFFF
	// 关键字最长 79 个字符。
	maxPNGKeywordLen = 79
)

var errNotPNG = errors.New("数据不是 PNG")

// 写进图里的生成参数。绝不包含 API Key、上游地址、渠道名。
type embeddedGenerationParams struct {
	V                 int    `json:"v"`
	Mode              string `json:"mode"`
	Prompt            string `json:"prompt,omitempty"`
	NegativePrompt    string `json:"negativePrompt,omitempty"`
	Model             string `json:"model,omitempty"`
	Size              string `json:"size,omitempty"`
	Quality           string `json:"quality,omitempty"`
	Seed              int64  `json:"seed,omitempty"`
	OutputFormat      string `json:"outputFormat,omitempty"`
	Background        string `json:"background,omitempty"`
	OutputCompression int    `json:"outputCompression,omitempty"`
	InputFidelity     string `json:"inputFidelity,omitempty"`
	ImageStyle        string `json:"imageStyle,omitempty"`
	Moderation        string `json:"moderation,omitempty"`
}

// 按这次请求的参数拼出要写进图里的内容。mode 传 client.ModeEdit / client.ModeGenerate，
// outputFormat 传这次实际落盘的格式。
func buildEmbeddedGenerationParams(opts GenerateOptions, mode client.Mode, outputFormat string) embeddedGenerationParams {
	// 字符串统一去掉首尾空白，空的就让 omitempty 丢掉，别在图里留空字段。
	return embeddedGenerationParams{
		V:                 embeddedParamsVersion,
		Mode:              string(mode),
		Prompt:            strings.TrimSpace(opts.Prompt),
		NegativePrompt:    strings.TrimSpace(opts.NegativePrompt),
		Model:             strings.TrimSpace(opts.ImageModelID),
		Size:              strings.TrimSpace(opts.Size),
		Quality:           strings.TrimSpace(opts.Quality),
		Seed:              opts.Seed,
		OutputFormat:      strings.TrimSpace(outputFormat),
		Background:        strings.TrimSpace(opts.Background),
		OutputCompression: opts.OutputCompression,
		InputFidelity:     strings.TrimSpace(opts.InputFidelity),
		ImageStyle:        strings.TrimSpace(opts.ImageStyle),
		Moderation:        strings.TrimSpace(opts.Moderation),
	}
}

// 在 IHDR 后面插一个 iTXt 块。data 不是 PNG（看文件签名）时原样返回，第二个返回值 false。
func embedGenerationParamsInPNG(data []byte, params embeddedGenerationParams) ([]byte, bool) {
	text, err := json.Marshal(params)
	if err != nil {
		return data, false
	}
	out, err := insertPNGTextChunk(data, embeddedParamsKeyword, string(text))
	if err != nil {
		// 写不进去不算错：原图照旧返回，调用方该保存的还是保存。
		return data, false
	}
	return out, true
}

// base64 版本：解不开或不是 PNG 时原样返回 b64，第二个返回值 false。
func embedGenerationParamsInPNGBase64(b64 string, params embeddedGenerationParams) (string, bool) {
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return b64, false
	}
	out, ok := embedGenerationParamsInPNG(raw, params)
	if !ok {
		return b64, false
	}
	return base64.StdEncoding.EncodeToString(out), true
}

// maybeEmbedGenerationParams 是出图保存前的那道关口：开关关着、这张图不是 PNG、
// 或者块写不进去时，原样返回传进来的 base64，第二个返回值 false。
func maybeEmbedGenerationParams(b64 string, opts GenerateOptions, mode client.Mode, outputFormat string) (string, bool) {
	if !opts.EmbedParameters {
		return b64, false
	}
	return embedGenerationParamsInPNGBase64(b64, buildEmbeddedGenerationParams(opts, mode, outputFormat))
}

// 通用的插块函数，测试直接用它。keyword 必须是 1..79 个 Latin-1 字符。
func insertPNGTextChunk(data []byte, keyword, text string) ([]byte, error) {
	if !hasFullPNGSignature(data) {
		return nil, errNotPNG
	}
	keywordBytes, err := latin1PNGKeyword(keyword)
	if err != nil {
		return nil, err
	}
	// 新块插在 IHDR 后面，所以先把 IHDR 整块（含 CRC）量出来。
	insertAt, err := pngIHDREnd(data)
	if err != nil {
		return nil, err
	}

	// iTXt 数据段：关键字 + 0 + 压缩标志 + 压缩方法 + 语言标签 + 0 + 翻译后的关键字 + 0 + 正文。
	const separators = 5
	if len(keywordBytes)+separators+len(text) > maxPNGChunkSize {
		return nil, fmt.Errorf("PNG 文本块太大，放不下 %d 字节正文", len(text))
	}
	section := make([]byte, 0, len(keywordBytes)+separators+len(text))
	section = append(section, keywordBytes...)
	section = append(section, 0x00) // 关键字结束
	section = append(section, 0x00) // 压缩标志：0 = 不压缩
	section = append(section, 0x00) // 压缩方法：不压缩时也要写 0
	section = append(section, 0x00) // 语言标签为空
	section = append(section, 0x00) // 翻译后的关键字为空
	section = append(section, text...)

	// 块本体：长度(4) + 类型(4) + 数据 + CRC(4)，CRC 只算「类型 + 数据」。
	chunk := make([]byte, 0, 12+len(section))
	chunk = binary.BigEndian.AppendUint32(chunk, uint32(len(section)))
	chunk = append(chunk, pngTextChunkType...)
	chunk = append(chunk, section...)
	chunk = binary.BigEndian.AppendUint32(chunk, crc32.ChecksumIEEE(chunk[4:]))

	// 另开一块内存，别动调用方的切片。
	out := make([]byte, 0, len(data)+len(chunk))
	out = append(out, data[:insertAt]...)
	out = append(out, chunk...)
	out = append(out, data[insertAt:]...)
	return out, nil
}

// hasFullPNGSignature 比对完整的 8 字节文件头。imports.go 里的 hasPNGSignature 只看前 4 字节，
// 这里要严格到底：签名差一个字节就不往里写块。
func hasFullPNGSignature(data []byte) bool {
	return len(data) >= len(pngSignature) && string(data[:len(pngSignature)]) == pngSignature
}

// pngIHDREnd 返回 IHDR 块结束后的偏移，顺便校验长度，截断或乱码的文件直接报错不 panic。
func pngIHDREnd(data []byte) (int, error) {
	const sigLen = len(pngSignature)
	// 块头是 8 字节：长度 + 类型。
	if len(data) < sigLen+8 {
		return 0, errors.New("PNG 数据不完整：读不到 IHDR 块头")
	}
	if string(data[sigLen+4:sigLen+8]) != "IHDR" {
		return 0, errors.New("PNG 第一个块不是 IHDR")
	}
	size := binary.BigEndian.Uint32(data[sigLen : sigLen+4])
	if size > maxPNGChunkSize {
		return 0, fmt.Errorf("IHDR 块长度 %d 超出规范上限", size)
	}
	// 用 uint64 算，避免 32 位平台上相加溢出。
	end := uint64(sigLen) + 8 + uint64(size) + 4
	if end > uint64(len(data)) {
		return 0, errors.New("PNG 数据不完整：IHDR 块被截断")
	}
	return int(end), nil
}

// latin1PNGKeyword 校验关键字并转成规范要求的 Latin-1 字节。
func latin1PNGKeyword(keyword string) ([]byte, error) {
	out := make([]byte, 0, len(keyword))
	for _, r := range keyword {
		// 规范只允许可打印的 Latin-1：32..126 和 161..255。
		if (r >= 32 && r <= 126) || (r >= 161 && r <= 255) {
			out = append(out, byte(r))
			continue
		}
		return nil, fmt.Errorf("PNG 文本块关键字含非法字符 %q", r)
	}
	if len(out) == 0 || len(out) > maxPNGKeywordLen {
		return nil, fmt.Errorf("PNG 文本块关键字长度必须是 1..%d，当前 %d", maxPNGKeywordLen, len(out))
	}
	if out[0] == ' ' || out[len(out)-1] == ' ' {
		return nil, errors.New("PNG 文本块关键字不能以空格开头或结尾")
	}
	return out, nil
}
