package backend

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"hash/crc32"
	"image"
	"image/color"
	"image/png"
	"strings"
	"testing"

	"github.com/yuanhua/image-gptcodex/pkg/client"
)

// pngChunk 是测试里自己解出来的一个块，用来独立验证写出去的字节。
type pngChunk struct {
	Type string
	Data []byte
	CRC  uint32
}

// parsePNGChunks 把整个块流拆开，顺带检查长度不越界。
func parsePNGChunks(t *testing.T, data []byte) []pngChunk {
	t.Helper()
	if !bytes.HasPrefix(data, []byte(pngSignature)) {
		t.Fatalf("缺少 PNG 签名")
	}
	var chunks []pngChunk
	offset := len(pngSignature)
	for offset < len(data) {
		if offset+8 > len(data) {
			t.Fatalf("偏移 %d 处块头被截断", offset)
		}
		size := int(binary.BigEndian.Uint32(data[offset : offset+4]))
		chunkType := string(data[offset+4 : offset+8])
		if offset+8+size+4 > len(data) {
			t.Fatalf("偏移 %d 处 %s 块被截断", offset, chunkType)
		}
		body := data[offset+8 : offset+8+size]
		crc := binary.BigEndian.Uint32(data[offset+8+size : offset+12+size])
		chunks = append(chunks, pngChunk{Type: chunkType, Data: body, CRC: crc})
		offset += 12 + size
	}
	return chunks
}

// decodeITXtKeyword 按 iTXt 的数据段格式取出关键字和正文。
func decodeITXtKeyword(t *testing.T, data []byte) (keyword, text string) {
	t.Helper()
	sep := bytes.IndexByte(data, 0x00)
	if sep < 0 {
		t.Fatalf("iTXt 数据段里找不到关键字结束符")
	}
	keyword = string(data[:sep])
	rest := data[sep+1:]
	// 压缩标志、压缩方法各 1 字节，然后是语言标签和翻译后的关键字两个以 0 结尾的串。
	if len(rest) < 2 {
		t.Fatalf("iTXt 数据段缺少压缩标志/方法")
	}
	if rest[0] != 0x00 {
		t.Fatalf("压缩标志应为 0，实际 %d", rest[0])
	}
	if rest[1] != 0x00 {
		t.Fatalf("压缩方法应为 0，实际 %d", rest[1])
	}
	rest = rest[2:]
	langEnd := bytes.IndexByte(rest, 0x00)
	if langEnd < 0 {
		t.Fatalf("iTXt 数据段缺少语言标签结束符")
	}
	if langEnd != 0 {
		t.Fatalf("语言标签应为空，实际 %q", rest[:langEnd])
	}
	rest = rest[langEnd+1:]
	transEnd := bytes.IndexByte(rest, 0x00)
	if transEnd < 0 {
		t.Fatalf("iTXt 数据段缺少翻译关键字结束符")
	}
	if transEnd != 0 {
		t.Fatalf("翻译后的关键字应为空，实际 %q", rest[:transEnd])
	}
	return keyword, string(rest[transEnd+1:])
}

// tinyPNG 编一张小图，像素值固定，方便比对插块前后有没有被改坏。
func tinyPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 3, 2))
	for y := 0; y < 2; y++ {
		for x := 0; x < 3; x++ {
			img.Set(x, y, color.RGBA{R: uint8(10 * x), G: uint8(20 * y), B: 200, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("编码测试 PNG 失败: %v", err)
	}
	return buf.Bytes()
}

func sampleParams() embeddedGenerationParams {
	return embeddedGenerationParams{
		V:                 embeddedParamsVersion,
		Mode:              string(client.ModeGenerate),
		Prompt:            "一只赛博朋克猫",
		NegativePrompt:    "模糊",
		Model:             "gpt-image-2.6-sunburst",
		Size:              "1024x1024",
		Quality:           "high",
		Seed:              42,
		OutputFormat:      "png",
		Background:        "transparent",
		OutputCompression: 80,
		InputFidelity:     "high",
		ImageStyle:        "vivid",
		Moderation:        "low",
	}
}

// 插块之后 image/png 还得认，而且像素一个都不能变。
func TestEmbedGenerationParamsInPNGKeepsImageDecodable(t *testing.T) {
	original := tinyPNG(t)
	before, err := png.Decode(bytes.NewReader(original))
	if err != nil {
		t.Fatalf("解码原图失败: %v", err)
	}

	out, ok := embedGenerationParamsInPNG(original, sampleParams())
	if !ok {
		t.Fatalf("embedGenerationParamsInPNG 应当成功")
	}
	if len(out) <= len(original) {
		t.Fatalf("插块后字节数应变大，原 %d 现 %d", len(original), len(out))
	}

	after, err := png.Decode(bytes.NewReader(out))
	if err != nil {
		t.Fatalf("解码插块后的图失败: %v", err)
	}
	if after.Bounds() != before.Bounds() {
		t.Fatalf("尺寸变了：原 %v 现 %v", before.Bounds(), after.Bounds())
	}
	b := before.Bounds()
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			r1, g1, b1, a1 := before.At(x, y).RGBA()
			r2, g2, b2, a2 := after.At(x, y).RGBA()
			if r1 != r2 || g1 != g2 || b1 != b2 || a1 != a2 {
				t.Fatalf("像素 (%d,%d) 变了：原 %v 现 %v", x, y, before.At(x, y), after.At(x, y))
			}
		}
	}
}

// 参数要能完整读回来：关键字对、CRC 对、JSON 能反解成同一个结构。
func TestEmbedGenerationParamsInPNGRoundTrip(t *testing.T) {
	original := tinyPNG(t)
	params := sampleParams()
	out, ok := embedGenerationParamsInPNG(original, params)
	if !ok {
		t.Fatalf("embedGenerationParamsInPNG 应当成功")
	}

	chunks := parsePNGChunks(t, out)
	if len(chunks) < 2 {
		t.Fatalf("块数太少: %d", len(chunks))
	}
	if chunks[0].Type != "IHDR" {
		t.Fatalf("第一个块应为 IHDR，实际 %s", chunks[0].Type)
	}
	// 必须紧跟在 IHDR 后面。
	if chunks[1].Type != pngTextChunkType {
		t.Fatalf("第二个块应为 %s，实际 %s", pngTextChunkType, chunks[1].Type)
	}

	// CRC 自己重算一遍，算的是「类型 + 数据」。
	wantCRC := crc32.ChecksumIEEE(append([]byte(chunks[1].Type), chunks[1].Data...))
	if chunks[1].CRC != wantCRC {
		t.Fatalf("CRC 不对：写入 %#08x 重算 %#08x", chunks[1].CRC, wantCRC)
	}

	keyword, text := decodeITXtKeyword(t, chunks[1].Data)
	if keyword != embeddedParamsKeyword {
		t.Fatalf("关键字应为 %q，实际 %q", embeddedParamsKeyword, keyword)
	}
	var got embeddedGenerationParams
	if err := json.Unmarshal([]byte(text), &got); err != nil {
		t.Fatalf("反解参数 JSON 失败: %v (正文 %q)", err, text)
	}
	if got != params {
		t.Fatalf("参数没对上：\n写入 %+v\n读回 %+v", params, got)
	}
	// 紧凑 JSON：不该有换行或缩进。
	if strings.ContainsAny(text, "\n\t") {
		t.Fatalf("JSON 应为紧凑格式，实际 %q", text)
	}
}

// 不是 PNG 的数据原样返回，一个字节都不许动。
func TestEmbedGenerationParamsInPNGRejectsNonPNG(t *testing.T) {
	cases := map[string][]byte{
		"纯文本":    []byte("not a png"),
		"JPEG 头": {0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F'},
		"空数据":    {},
		"签名差一字节": append([]byte("\x89PNG\r\n\x1a\x0a"[:7]), 0x00),
	}
	for name, input := range cases {
		t.Run(name, func(t *testing.T) {
			snapshot := append([]byte(nil), input...)
			out, ok := embedGenerationParamsInPNG(input, sampleParams())
			if ok {
				t.Fatalf("非 PNG 应返回 false")
			}
			if !bytes.Equal(out, snapshot) {
				t.Fatalf("非 PNG 应原样返回：原 %v 现 %v", snapshot, out)
			}
			if !bytes.Equal(input, snapshot) {
				t.Fatalf("调用方的切片被改了")
			}
		})
	}
}

// 签名对但 IHDR 不完整的，insertPNGTextChunk 要报错而不是 panic。
func TestInsertPNGTextChunkRejectsMalformedPNG(t *testing.T) {
	full := tinyPNG(t)
	cases := map[string][]byte{
		"只有签名":       []byte(pngSignature),
		"块头被截断":      full[:len(pngSignature)+5],
		"IHDR 数据截断":  full[:len(pngSignature)+8+5],
		"IHDR 缺 CRC": full[:len(pngSignature)+8+13+2],
		"首块不是 IHDR": append(append([]byte(pngSignature),
			0x00, 0x00, 0x00, 0x01), []byte("gAMA")...),
		"IHDR 长度超上限": append([]byte(pngSignature),
			append([]byte{0xFF, 0xFF, 0xFF, 0xFF}, []byte("IHDR")...)...),
	}
	for name, input := range cases {
		t.Run(name, func(t *testing.T) {
			snapshot := append([]byte(nil), input...)
			if _, err := insertPNGTextChunk(input, embeddedParamsKeyword, "{}"); err == nil {
				t.Fatalf("残缺 PNG 应当报错")
			}
			// 包装层对同样的输入要原样退回。
			out, ok := embedGenerationParamsInPNG(input, sampleParams())
			if ok {
				t.Fatalf("残缺 PNG 应返回 false")
			}
			if !bytes.Equal(out, snapshot) {
				t.Fatalf("残缺 PNG 应原样返回")
			}
		})
	}
}

// 关键字不合规矩就报错。
func TestInsertPNGTextChunkValidatesKeyword(t *testing.T) {
	full := tinyPNG(t)
	bad := map[string]string{
		"空关键字":      "",
		"超过 79":     strings.Repeat("k", 80),
		"非 Latin-1": "中文关键字",
		"控制字符":      "bad\x01key",
		"换行":        "bad\nkey",
		"首尾空格":      " image-studio ",
	}
	for name, keyword := range bad {
		t.Run(name, func(t *testing.T) {
			if _, err := insertPNGTextChunk(full, keyword, "{}"); err == nil {
				t.Fatalf("关键字 %q 应当被拒", keyword)
			}
		})
	}
	// 刚好 79 个字符要能过。
	if _, err := insertPNGTextChunk(full, strings.Repeat("k", maxPNGKeywordLen), "{}"); err != nil {
		t.Fatalf("79 字符关键字应当通过: %v", err)
	}
}

// 写进图里的参数绝不能带上 API Key、上游地址这类秘密。
func TestBuildEmbeddedGenerationParamsOmitsSecrets(t *testing.T) {
	const (
		apiKey  = "sk-super-secret-key-123456"
		baseURL = "https://private-relay.example.com/v1"
	)
	opts := GenerateOptions{
		APIKey:            apiKey,
		BaseURL:           baseURL,
		TextModelID:       "gpt-6-sol",
		ImageModelID:      "gpt-image-2.6-sunburst",
		Prompt:            "  一只猫  ",
		NegativePrompt:    "  模糊  ",
		Size:              " 1024x1024 ",
		Quality:           " high ",
		Seed:              7,
		Background:        " transparent ",
		OutputCompression: 90,
		InputFidelity:     " high ",
		ImageStyle:        " vivid ",
		Moderation:        " low ",
		UserIdentifier:    "user-abc",
		ProxyURL:          "http://127.0.0.1:7890",
	}
	params := buildEmbeddedGenerationParams(opts, client.ModeEdit, "webp")

	raw, err := json.Marshal(params)
	if err != nil {
		t.Fatalf("序列化参数失败: %v", err)
	}
	got := string(raw)
	for _, secret := range []string{apiKey, baseURL, "private-relay.example.com", "gpt-6-sol", "user-abc", "7890"} {
		if strings.Contains(got, secret) {
			t.Fatalf("JSON 里不该出现 %q：%s", secret, got)
		}
	}
	if !strings.Contains(got, "gpt-image-2.6-sunburst") {
		t.Fatalf("JSON 里应包含图片模型：%s", got)
	}

	// 白名单兜底：以后给结构体加字段也不会悄悄把秘密带进来。
	var keyed map[string]any
	if err := json.Unmarshal(raw, &keyed); err != nil {
		t.Fatalf("反解参数失败: %v", err)
	}
	allowed := map[string]bool{
		"v": true, "mode": true, "prompt": true, "negativePrompt": true,
		"model": true, "size": true, "quality": true, "seed": true,
		"outputFormat": true, "background": true, "outputCompression": true,
		"inputFidelity": true, "imageStyle": true, "moderation": true,
	}
	for key := range keyed {
		if !allowed[key] {
			t.Fatalf("出现未预期的字段 %q，确认它不含敏感信息后再加进白名单", key)
		}
	}

	// 顺手确认字符串都去过空白、模式和落盘格式按入参来。
	want := embeddedGenerationParams{
		V: embeddedParamsVersion, Mode: "edit", Prompt: "一只猫",
		NegativePrompt: "模糊", Model: "gpt-image-2.6-sunburst",
		Size: "1024x1024", Quality: "high", Seed: 7, OutputFormat: "webp",
		Background: "transparent", OutputCompression: 90,
		InputFidelity: "high", ImageStyle: "vivid", Moderation: "low",
	}
	if params != want {
		t.Fatalf("参数没对上：\n期望 %+v\n实际 %+v", want, params)
	}
}

// 空字段不写进 JSON。
func TestBuildEmbeddedGenerationParamsOmitsEmptyFields(t *testing.T) {
	opts := GenerateOptions{Prompt: "  只有提示词  "}
	params := buildEmbeddedGenerationParams(opts, client.ModeGenerate, "")

	raw, err := json.Marshal(params)
	if err != nil {
		t.Fatalf("序列化参数失败: %v", err)
	}
	var keyed map[string]any
	if err := json.Unmarshal(raw, &keyed); err != nil {
		t.Fatalf("反解参数失败: %v", err)
	}
	// v 没有 omitempty，mode 和 prompt 有值，其余都该被丢掉。
	wantKeys := []string{"v", "mode", "prompt"}
	if len(keyed) != len(wantKeys) {
		t.Fatalf("只应剩 %v，实际 %s", wantKeys, raw)
	}
	for _, key := range wantKeys {
		if _, ok := keyed[key]; !ok {
			t.Fatalf("缺少字段 %q：%s", key, raw)
		}
	}
	if keyed["prompt"] != "只有提示词" {
		t.Fatalf("提示词应去掉首尾空白，实际 %v", keyed["prompt"])
	}
}

// base64 包装层：正常图插块，解不开或不是 PNG 的原样退回。
func TestEmbedGenerationParamsInPNGBase64(t *testing.T) {
	validPNG := base64.StdEncoding.EncodeToString(tinyPNG(t))
	params := sampleParams()

	t.Run("正常 PNG", func(t *testing.T) {
		out, ok := embedGenerationParamsInPNGBase64(validPNG, params)
		if !ok {
			t.Fatalf("合法 base64 PNG 应当成功")
		}
		if out == validPNG {
			t.Fatalf("内容应当变化")
		}
		decoded, err := base64.StdEncoding.DecodeString(out)
		if err != nil {
			t.Fatalf("结果不是合法 base64: %v", err)
		}
		if _, err := png.Decode(bytes.NewReader(decoded)); err != nil {
			t.Fatalf("结果不是合法 PNG: %v", err)
		}
		chunks := parsePNGChunks(t, decoded)
		if chunks[1].Type != pngTextChunkType {
			t.Fatalf("第二个块应为 %s，实际 %s", pngTextChunkType, chunks[1].Type)
		}
		keyword, text := decodeITXtKeyword(t, chunks[1].Data)
		if keyword != embeddedParamsKeyword {
			t.Fatalf("关键字应为 %q，实际 %q", embeddedParamsKeyword, keyword)
		}
		var got embeddedGenerationParams
		if err := json.Unmarshal([]byte(text), &got); err != nil {
			t.Fatalf("反解参数失败: %v", err)
		}
		if got != params {
			t.Fatalf("参数没对上：\n写入 %+v\n读回 %+v", params, got)
		}
	})

	t.Run("非法 base64", func(t *testing.T) {
		const input = "这不是 base64!!!"
		out, ok := embedGenerationParamsInPNGBase64(input, params)
		if ok {
			t.Fatalf("非法 base64 应返回 false")
		}
		if out != input {
			t.Fatalf("非法 base64 应原样返回，实际 %q", out)
		}
	})

	t.Run("base64 里不是 PNG", func(t *testing.T) {
		input := base64.StdEncoding.EncodeToString([]byte("not a png at all"))
		out, ok := embedGenerationParamsInPNGBase64(input, params)
		if ok {
			t.Fatalf("非 PNG 应返回 false")
		}
		if out != input {
			t.Fatalf("非 PNG 应原样返回，实际 %q", out)
		}
	})

	t.Run("空串", func(t *testing.T) {
		out, ok := embedGenerationParamsInPNGBase64("", params)
		if ok {
			t.Fatalf("空串应返回 false")
		}
		if out != "" {
			t.Fatalf("空串应原样返回，实际 %q", out)
		}
	})
}

// 插块不能动调用方的切片。
func TestInsertPNGTextChunkDoesNotMutateInput(t *testing.T) {
	original := tinyPNG(t)
	snapshot := append([]byte(nil), original...)
	out, err := insertPNGTextChunk(original, embeddedParamsKeyword, `{"v":1}`)
	if err != nil {
		t.Fatalf("插块失败: %v", err)
	}
	if !bytes.Equal(original, snapshot) {
		t.Fatalf("调用方的切片被改了")
	}
	// 改返回值也不该反过来影响原切片。
	out[len(out)-1] ^= 0xFF
	if !bytes.Equal(original, snapshot) {
		t.Fatalf("返回值和入参共享了底层数组")
	}
}
