package backend

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"testing"

	"github.com/yuanhua/image-gptcodex/pkg/client"
)

// 出图保存前那道关口的行为：开关关着一个字节都不写，开着才写。

func tinyPNGBase64(t *testing.T) string {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.RGBA{R: 1, G: 2, B: 3, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}

func TestMaybeEmbedGenerationParamsRespectsTheSwitch(t *testing.T) {
	original := tinyPNGBase64(t)
	opts := GenerateOptions{
		Prompt:       "一只猫",
		Size:         "1024x1024",
		Quality:      "high",
		Seed:         42,
		ImageModelID: "gpt-image-1",
		APIKey:       "sk-secret-value",
		BaseURL:      "https://upstream.invalid/v1",
	}

	// 开关关着：原样返回，图一个字节都没动。
	off, ok := maybeEmbedGenerationParams(original, opts, client.ModeGenerate, "png")
	if ok {
		t.Fatal("switch is off, nothing should be written")
	}
	if off != original {
		t.Fatal("the image must come back byte for byte when the switch is off")
	}
	raw, err := base64.StdEncoding.DecodeString(off)
	if err != nil {
		t.Fatal(err)
	}
	if readPNGChunkText(t, raw, embeddedParamsKeyword) != "" {
		t.Fatal("an untouched image must not carry parameters")
	}

	// 开关打开：参数写进去了，图还能解码。
	opts.EmbedParameters = true
	on, ok := maybeEmbedGenerationParams(original, opts, client.ModeGenerate, "png")
	if !ok {
		t.Fatal("switch is on and the image is a PNG, parameters should be written")
	}
	if on == original {
		t.Fatal("the image should have grown a chunk")
	}
	withParams, err := base64.StdEncoding.DecodeString(on)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := png.Decode(bytes.NewReader(withParams)); err != nil {
		t.Fatalf("image no longer decodes: %v", err)
	}
	text := readPNGChunkText(t, withParams, embeddedParamsKeyword)
	if text == "" {
		t.Fatal("parameters were not written")
	}
	// 绝不把密钥和上游地址写进图里。
	if bytes.Contains([]byte(text), []byte("sk-secret-value")) || bytes.Contains([]byte(text), []byte("upstream.invalid")) {
		t.Fatalf("secrets leaked into the image: %s", text)
	}
	if !bytes.Contains([]byte(text), []byte("gpt-image-1")) {
		t.Fatalf("model is missing: %s", text)
	}
}

func TestMaybeEmbedGenerationParamsLeavesNonPNGAlone(t *testing.T) {
	// JPEG 之类的结果：开关开着也原样返回。
	jpegish := base64.StdEncoding.EncodeToString([]byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F'})
	opts := GenerateOptions{EmbedParameters: true, Prompt: "x"}
	out, ok := maybeEmbedGenerationParams(jpegish, opts, client.ModeGenerate, "jpeg")
	if ok {
		t.Fatal("a non-PNG result must not be rewritten")
	}
	if out != jpegish {
		t.Fatal("a non-PNG result must come back unchanged")
	}

	// 连 base64 都解不开时同样原样返回，不能把出图流程带崩。
	out, ok = maybeEmbedGenerationParams("!!! not base64 !!!", opts, client.ModeEdit, "png")
	if ok || out != "!!! not base64 !!!" {
		t.Fatalf("undecodable input must come back unchanged, got ok=%v", ok)
	}
}

// readPNGChunkText 在测试里按规范走一遍块流，取出某个关键字的 iTXt 文本。
// 没有就返回空串。
func readPNGChunkText(t *testing.T, data []byte, keyword string) string {
	t.Helper()
	const sigLen = 8
	if len(data) < sigLen {
		return ""
	}
	offset := sigLen
	for offset+12 <= len(data) {
		length := int(uint32(data[offset])<<24 | uint32(data[offset+1])<<16 | uint32(data[offset+2])<<8 | uint32(data[offset+3]))
		if length < 0 || offset+12+length > len(data) {
			return ""
		}
		chunkType := string(data[offset+4 : offset+8])
		section := data[offset+8 : offset+8+length]
		if chunkType == "iTXt" {
			if sep := bytes.IndexByte(section, 0); sep > 0 && string(section[:sep]) == keyword {
				// 关键字 0 + 压缩标志 + 压缩方法 + 语言 0 + 翻译后的关键字 0 + 正文。
				rest := section[sep+3:]
				langEnd := bytes.IndexByte(rest, 0)
				if langEnd < 0 {
					return ""
				}
				rest = rest[langEnd+1:]
				transEnd := bytes.IndexByte(rest, 0)
				if transEnd < 0 {
					return ""
				}
				return string(rest[transEnd+1:])
			}
		}
		if chunkType == "IEND" {
			return ""
		}
		offset += 12 + length
	}
	return ""
}
