package client

import (
	"errors"
	"strings"
)

const (
	BaseURL                   = "" // 不再内置默认上游;调用方必须显式提供 Options.BaseURL
	TextModel                 = "gpt-6-sol"
	ImageModel                = "gpt-image-2.6-sunburst"
	DefaultSize               = "1024x1024"
	DefaultQuality            = "auto"
	DefaultComplexity         = "high"
	OutputFormat              = "png"
	DefaultBackground         = "auto"
	DefaultOutputCompression  = 100
	DefaultInputFidelity      = "auto"
	DefaultImageStyle         = "default"
	DefaultModeration         = "low"
	DefaultReasoningEffort    = "xhigh"
	DefaultPartialImages      = 1
	DefaultGIFFrameCount      = 9
	DefaultGIFFrameDurationMs = 200
	MinGIFFrameCount          = 2
	MaxGIFFrameCount          = 16
	MinGIFFrameDurationMs     = 20
	MaxGIFFrameDurationMs     = 2000
	DefaultAutoRetryCount     = 5
	MaxAutoRetryCount         = 10
	MaxInputImageBytes        = 50 * 1024 * 1024
	MaxAttempts               = DefaultAutoRetryCount + 1
)

// Tunable knobs (exposed as vars so tests can shrink them).
var (
	RetryBackoffSeconds  = 15
	StatusIntervalSecond = 10
	// Version 在构建时通过 ldflags 注入;本地未注入时回退到开发标识。
	Version = "0.1.5"
)

// UserAgent 返回所有上游请求统一使用的客户端标识。
func UserAgent() string {
	return "image-studio/" + Version
}

var SupportedImageMime = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif":  "image/gif",
	".svg":  "image/svg+xml",
}

type SizeOption struct {
	Label string
	Value string
}

var SizeOptions = []SizeOption{
	{"自适应 auto(让上游决定)", "auto"},
	{"正方形 1024x1024", "1024x1024"},
	{"横版 1536x1024", "1536x1024"},
	{"竖版 1024x1536", "1024x1536"},
	{"宽屏 2048x1152", "2048x1152"},
	{"竖屏 1152x2048", "1152x2048"},
}

type QualityOption struct {
	Label string
	Value string
}

var QualityOptions = []QualityOption{
	{"标准 auto(推荐)", "auto"},
	{"极高 max", "max"},
	{"超高 xhigh", "xhigh"},
	{"高质量 high", "high"},
	{"中等 medium", "medium"},
	{"快速草稿 low", "low"},
}

// OutputFormatOption — gpt-image / Images API 支持的输出格式枚举。
type OutputFormatOption struct {
	Label string
	Value string
}

// OutputFormatOptions 列出可作为 output_format 参数的图像编码。
// "jpeg" 走标准 MIME 名,落盘时映射为 .jpg 扩展名。
var OutputFormatOptions = []OutputFormatOption{
	{"PNG(无损,推荐)", "png"},
	{"JPEG(更小)", "jpeg"},
	{"WebP", "webp"},
	{"GIF(动画)", "gif"},
	{"SVG(矢量)", "svg"},
}

// FileExtForFormat 把 output_format(如 "jpeg")映射到文件扩展名(不含点)。
// 未知 / 空 → 回退到默认 OutputFormat 常量(png)。
func FileExtForFormat(format string) string {
	normalized := strings.ToLower(strings.TrimSpace(format))
	switch normalized {
	case "jpeg":
		return "jpg"
	case "jpg", "png", "webp", "gif", "svg":
		return normalized
	}
	return OutputFormat
}

// NormalizeOutputFormat accepts the formats supported by the current Images API
// contract and falls back to PNG for stale or unsupported persisted settings.
func NormalizeOutputFormat(format string) string {
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "png", "jpeg", "webp", "gif", "svg":
		return strings.ToLower(strings.TrimSpace(format))
	default:
		return OutputFormat
	}
}

func IsNonStreamingOutputFormat(format string) bool {
	format = NormalizeOutputFormat(format)
	return format == "gif" || format == "svg"
}

// Mode is "generate" (text-to-image) or "edit" (image-to-image).
type Mode string

const (
	ModeGenerate Mode = "generate"
	ModeEdit     Mode = "edit"
)

// APIMode selects which upstream contract to use.
//
//   - APIModeResponses: 老路径,POST /v1/responses(OpenAI Responses API 形态)
//     模型内置的 image_generation 工具,SSE 流式 → 兼容 Cloudflare 524/504。
//   - APIModeImages: 标准 OpenAI Images API,POST /v1/images/generations(文生图)
//     与 /v1/images/edits(图生图,multipart),一次性 JSON 响应,无 SSE 保活,
//     适合走 cloudflare 比较稳的中转站,或上游不支持 Responses API 的场景。
type APIMode string

const (
	APIModeResponses APIMode = "responses"
	APIModeImages    APIMode = "images"
)

// Provider selects the upstream vendor contract. Empty values retain the
// historical OpenAI-compatible behavior.
type Provider string

const (
	ProviderOpenAI Provider = "openai"
	ProviderGoogle Provider = "google"
	ProviderGrok   Provider = "grok"
)

type ResponsesTransport string

const (
	ResponsesTransportSSE       ResponsesTransport = "sse"
	ResponsesTransportWebSocket ResponsesTransport = "websocket"
)

type RequestPolicy string

const (
	RequestPolicyOpenAI RequestPolicy = "openai"
	RequestPolicyCompat RequestPolicy = "compat"
)

// Options drives a single image request.
type Options struct {
	CustomHeaders []CustomHeader
	APIKey        string
	Prompt        string
	Mode          Mode
	Size          string
	Quality       string
	// Complexity controls GPT Image 2.6 planning effort: low, medium, high.
	// Empty values fall back to the model default.
	Complexity string

	// OutputFormat:"png" | "jpeg" | "webp" | "gif" | "svg"。空时回退到 OutputFormat 常量。
	// Responses API 会把它放进 image_generation 工具的 output_format 参数;
	// Images API 同名字段(JSON 与 multipart 都支持)。落盘时按此值选扩展名。
	OutputFormat string

	// GIF-only animation controls. Zero values use the official defaults.
	FrameCount      int
	FrameDurationMs int

	// ImageDataURLs holds one or more data: URLs for edit / multi-reference
	// requests. When non-empty the request switches to "edit" action and each
	// URL becomes its own input_image content block (in order).
	ImageDataURLs []string

	// Deprecated: kept for callers that still pass a single source image.
	// If both are set, ImageDataURLs wins. Single URL is appended to the slice.
	ImageDataURL string

	// ImagePaths holds local filesystem paths of source images. Used by the
	// Images API (multipart upload of the raw file). When both ImageDataURLs
	// and ImagePaths are set, ImagePaths wins for Images API and ImageDataURLs
	// wins for Responses API.
	ImagePaths []string

	// APIMode selects between Responses API (default) and Images API.
	// Empty string is treated as APIModeResponses for back-compat.
	APIMode APIMode

	// Provider selects request paths, authentication, and payload semantics.
	// Google and Grok use their native image APIs and therefore imply Images.
	Provider Provider

	// ResponsesTransport selects how Responses API requests are transported.
	// Empty string is treated as ResponsesTransportSSE for back-compat.
	ResponsesTransport ResponsesTransport

	// RequestPolicy selects whether to send only OpenAI-documented fields
	// ("openai", default) or also include relay-oriented extension fields
	// such as seed / negative_prompt ("compat").
	RequestPolicy RequestPolicy

	// ImagesNewAPICompat toggles a relay-oriented Images API compatibility mode:
	// force response_format=b64_json and do not send stream/partial_images.
	// This is useful for some NewAPI-style relays that reject streaming fields.
	ImagesNewAPICompat bool

	// AllowInsecureConnection permits remote HTTP and disables HTTPS/WSS
	// certificate verification for this upstream. It must remain opt-in.
	AllowInsecureConnection bool

	// MaskB64 is a raw base64 image for edit requests. Images API uploads are
	// normalized with the first source into a same-size PNG pair.
	MaskB64 string

	// Seed pins the random source so users can reproduce a result. 0 means
	// "let the model pick", and the field is then omitted from the payload.
	Seed int64

	// Negative prompt — only included when non-empty. Whether the upstream
	// gptcodex-image tool reads it varies; sent for forward compatibility.
	NegativePrompt string

	// Background controls whether GPT image models render an automatic,
	// opaque, or transparent background.
	Background string

	// OutputCompression controls jpeg/webp compression (0-100).
	OutputCompression int

	// InputFidelity controls how strongly supported models preserve source
	// image details during edits/reference-image workflows.
	InputFidelity string

	// ImageStyle controls DALL-E 3 generation style. "default" omits the field.
	ImageStyle string

	// Moderation controls the upstream image safety filter. Empty / invalid
	// values fall back to DefaultModeration ("low").
	Moderation string

	// UserIdentifier is a stable end-user identifier used for abuse detection.
	// Responses API maps it to safety_identifier; Images API maps it to user.
	UserIdentifier string

	// Optional overrides for the URL and model IDs. Empty values fall back
	// to BaseURL / TextModel / ImageModel constants.
	BaseURL      string
	TextModelID  string
	ImageModelID string
	// ReasoningEffort controls Responses API reasoning.effort.
	ReasoningEffort string

	// Proxy controls outbound upstream HTTP(S) requests.
	// Empty Mode defaults to system proxy settings.
	Proxy ProxyConfig

	// NoPromptRevision is kept for backward compatibility. Responses API
	// payloads now always add instructions that ask the text model to pass the
	// prompt to image_generation verbatim. Images API ignores this field.
	NoPromptRevision bool

	// PartialImages controls streaming partial_images for GPT image models.
	// Negative values fall back to DefaultPartialImages; values above 3 are clamped.
	PartialImages int

	// DisablePreview forces partial_images = 0 for this request.
	DisablePreview bool

	// AutoRetryEnabled controls whether retryable upstream/transport failures are
	// retried automatically. Nil means "use the default" (enabled).
	AutoRetryEnabled *bool

	// AutoRetryCount controls how many extra retry attempts should be issued
	// after the initial request. Values <= 0 fall back to DefaultAutoRetryCount.
	AutoRetryCount int
}

// EffectiveImageDataURLs returns the merged list, deduplicating empty entries.
func (o Options) EffectiveImageDataURLs() []string {
	urls := make([]string, 0, len(o.ImageDataURLs)+1)
	for _, u := range o.ImageDataURLs {
		if u != "" {
			urls = append(urls, u)
		}
	}
	if o.ImageDataURL != "" {
		urls = append(urls, o.ImageDataURL)
	}
	return urls
}

// ImageResult is the extracted image payload.
type ImageResult struct {
	ImageB64      string
	RevisedPrompt string
	SourceEvent   string // "final" | "partial" | "json" | "images_api"
}

type PartialImage struct {
	ImageB64          string
	RevisedPrompt     string
	PartialImageIndex int
}

// Progress is streamed by Transport.Stream during a request.
type Progress struct {
	Stage   string // human-readable status, e.g. "图片正在生成"
	Elapsed int    // seconds since request start (filled by orchestrator, not Transport)
	Bytes   int64  // bytes received so far (filled by orchestrator)
}

// Request is what the transport actually sends.
type Request struct {
	URL           string
	CustomHeaders []CustomHeader
	APIKey        string
	Payload       []byte // JSON-encoded payload (UTF-8)
}

// Sentinel errors so callers (and tests) can branch on cause.
var (
	ErrNoImageInResponse = errors.New("no image base64 in response")
	ErrEmptyPrompt       = errors.New("prompt must not be empty")
	ErrEmptyAPIKey       = errors.New("api key must not be empty")
)
