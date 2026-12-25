// Turns the raw text of a failed upstream request into a short Chinese title
// and a hint about what to do next, so the user is not left reading
// `上游返回 HTTP 401: {"code":"INVALID_API_KEY",...}`. The raw text stays
// available: every place that shows the friendly version also offers the
// original.
//
// Errors reach the frontend as text, in a few shapes:
//   上游返回 HTTP 401: {"code":"INVALID_API_KEY","message":"Invalid API key"}
//   上游返回 429:You exceeded your current quota, ... (code: insufficient_quota)
//   upstream HTTP 503: {"error":{"message":"The engine is currently overloaded"}}
//   上游 /v1/models 返回 401: Invalid API key
//   websocket handshake failed: HTTP 403: ...
//   💳 上游账户额度不足 ...                     (the Go client's own wording)
//   Post "https://...": dial tcp: lookup x: no such host
// The rules look at the upstream's code / type / status fields and at
// keywords first, and only then at the HTTP status. Relays rewrite statuses
// (new-api can turn an upstream 401 into a 500) and share them between causes
// (OpenAI answers 429 both for "too fast" and for "out of money"), so the
// status is the weakest signal.
//
// Runs in the Android WebView too (Chrome 70 and up): no String#matchAll and
// no regex lookbehind here.

export type UpstreamErrorKind =
  | "invalid_key"
  | "insufficient_balance"
  | "rate_limited"
  | "model_unavailable"
  | "endpoint_unsupported"
  | "region_blocked"
  | "content_blocked"
  | "org_verification"
  | "permission_denied"
  | "payload_too_large"
  | "bad_request"
  | "service_unavailable"
  | "gateway_timeout"
  | "server_error"
  | "network_timeout"
  | "network_unreachable"
  | "dns_failed"
  | "tls_failed"
  | "proxy_failed"
  | "connection_dropped"
  | "network_failed";

// Where the user can fix it: the upstream settings (key, model, address) or
// the network settings (proxy). The other kinds are fixed by waiting and
// retrying, or by changing the request.
export type UpstreamErrorFix = "upstream" | "network";

export interface UpstreamErrorInfo {
  kind: UpstreamErrorKind;
  title: string;
  hint: string;
  fix?: UpstreamErrorFix;
  status?: number;
  raw: string;
}

const COPY: Record<UpstreamErrorKind, { title: string; hint: string; fix?: UpstreamErrorFix }> = {
  invalid_key: {
    title: "API Key 无效",
    hint: "上游拒绝了这个 Key：可能填错、过期、被禁用或额度已用完。到上游配置里重新粘贴 Key，或去中转站后台查看令牌状态。",
    fix: "upstream",
  },
  insufficient_balance: {
    title: "余额或额度不足",
    hint: "账户余额、令牌额度或套餐已经用完。到服务商或中转站后台充值、调高令牌额度，或换一条渠道。",
    fix: "upstream",
  },
  rate_limited: {
    title: "请求太频繁",
    hint: "上游限流了。等几十秒再试；经常遇到就减少同时生成的数量，或换一条渠道。",
  },
  model_unavailable: {
    title: "模型不可用",
    hint: "上游没有这个模型，或者当前 Key / 分组没有开通它。检查模型名，或在上游配置里重新拉取模型列表。",
    fix: "upstream",
  },
  endpoint_unsupported: {
    title: "上游不支持这个接口",
    hint: "这个地址上没有当前请求的接口。检查 BASE_URL 有没有填错，或在上游配置里换一种接口模式（Images / Responses）再试。",
    fix: "upstream",
  },
  region_blocked: {
    title: "所在地区不支持",
    hint: "服务商不向当前网络出口所在的地区提供服务。换一个受支持地区的代理，或改用中转站。",
    fix: "network",
  },
  content_blocked: {
    title: "内容被审核拦截",
    hint: "提示词或参考图触发了上游的内容审核，通常是涉及色情、暴力等内容。换个说法、去掉敏感元素或换一张参考图再试。",
  },
  org_verification: {
    title: "需要组织验证",
    hint: "这个模型要求 OpenAI 组织先完成身份验证。到 OpenAI 后台的组织设置里验证（通过后要等十几分钟生效），或换一个模型。",
    fix: "upstream",
  },
  permission_denied: {
    title: "没有访问权限",
    hint: "上游拒绝了这次请求：Key 没有这个模型或接口的权限、限制了可用 IP、账户被封禁，或被防火墙拦下。检查令牌设置，或换一条渠道。",
    fix: "upstream",
  },
  payload_too_large: {
    title: "请求内容太大",
    hint: "参考图太大或太多，超过了上游允许的大小。压缩或减少参考图后再试。",
  },
  bad_request: {
    title: "请求参数有误",
    hint: "上游不接受这次请求的参数，常见是尺寸、质量或图片格式不受支持。调整后再试，具体原因可以看原始响应。",
  },
  service_unavailable: {
    title: "上游暂时不可用",
    hint: "上游过载、在维护，或者中转站这一组暂时没有可用的线路。稍后再试，持续出现就换一条渠道。",
  },
  gateway_timeout: {
    title: "上游响应超时",
    hint: "中转站等上游出图等到超时了，高分辨率和多张图更容易遇到。稍后再试，或调低分辨率 / 质量。",
  },
  server_error: {
    title: "上游服务出错",
    hint: "服务商或中转站那边出了错。稍后再试，持续出现就换一条渠道，或把原始响应发给中转站排查。",
  },
  network_timeout: {
    title: "请求超时",
    hint: "等了很久都没收到上游的回应。检查网络和代理后再试。",
    fix: "network",
  },
  network_unreachable: {
    title: "连不上上游",
    hint: "连接被拒绝或网络不通。检查 BASE_URL 的地址和端口，以及代理设置。",
    fix: "network",
  },
  dns_failed: {
    title: "找不到上游地址",
    hint: "域名解析失败。检查 BASE_URL 有没有拼错，或当前网络能否访问这个域名。",
    fix: "upstream",
  },
  tls_failed: {
    title: "安全连接失败",
    hint: "HTTPS 证书校验或握手失败：可能是证书不受信、系统时间不对，或代理在拦截 HTTPS。",
    fix: "network",
  },
  proxy_failed: {
    title: "代理连接失败",
    hint: "连不上设置的代理。确认代理软件开着、地址和端口正确，或在运行与网络里换成直连。",
    fix: "network",
  },
  connection_dropped: {
    title: "连接中途断开",
    hint: "上游还没返回完连接就断了，常见于网络波动、中转站超时，或手机在后台断了网。再试一次；画图时尽量留在前台，或在系统设置里允许 Image Studio 后台运行。",
  },
  network_failed: {
    title: "连不上画图服务",
    hint: "检查网络，或在「画图服务」里核对服务地址",
    fix: "network",
  },
};

type Parsed = {
  status?: number;
  // The upstream's code / type / status / reason values, lower-cased.
  codes: string[];
  // Lower-cased text without links, request paths or gateway request ids, so
  // "/v1/models" or a billing link in a message cannot trigger a keyword.
  text: string;
};

const STATUS_PATTERNS: RegExp[] = [
  /\bhttp(?:\/\d(?:\.\d)?)?\s+(\d{3})\b/i,
  /返回\s*(\d{3})\b/,
  /\bcloudflare\s+(\d{3})\b/i,
  /\berror code:?\s+(\d{3})\b/i,
  /\bstatus(?:[ _]?code)?["']?\s*[:=]?\s*(\d{3})\b/i,
];

function errorStatus(value: number): number | undefined {
  return value >= 400 && value <= 599 ? value : undefined;
}

function parseStatus(raw: string): number | undefined {
  for (const pattern of STATUS_PATTERNS) {
    const match = raw.match(pattern);
    const status = match ? errorStatus(Number(match[1])) : undefined;
    if (status) return status;
  }
  return undefined;
}

type BodyFields = { codes: string[]; numericCode?: number };

const CODE_KEYS = ["code", "type", "status", "reason"];
const NESTED_KEYS = ["error", "errors", "details", "response"];

function collectFields(value: unknown, out: BodyFields, depth = 0): void {
  if (depth > 5 || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item) => collectFields(item, out, depth + 1));
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of CODE_KEYS) {
    const field = record[key];
    if (typeof field === "string" && field.trim()) out.codes.push(field.trim().toLowerCase());
    // Gemini puts the HTTP status in error.code.
    else if (key === "code" && typeof field === "number" && out.numericCode === undefined) out.numericCode = errorStatus(field);
  }
  for (const key of NESTED_KEYS) collectFields(record[key], out, depth + 1);
}

function parseBody(raw: string): BodyFields {
  const out: BodyFields = { codes: [] };
  const start = raw.indexOf("{");
  if (start === -1) return out;
  const end = raw.lastIndexOf("}");
  try {
    if (end <= start) throw new Error("no closing brace");
    collectFields(JSON.parse(raw.slice(start, end + 1)), out);
  } catch {
    // Previews are cut at 400 characters and stream logs hold several
    // objects, so pick the fields out one by one instead.
    const field = /"(?:code|type|status|reason)"\s*:\s*"([^"]{1,80})"/g;
    for (let match = field.exec(raw); match; match = field.exec(raw)) out.codes.push(match[1].trim().toLowerCase());
    const numeric = raw.match(/"code"\s*:\s*(\d{3})\b/);
    if (numeric) out.numericCode = errorStatus(Number(numeric[1]));
  }
  return out;
}

function normalizeText(raw: string): string {
  return raw
    .replace(/\s*\(request id:[^)]*\)/gi, " ")
    .replace(/https?:\/\/[^\s"'<>]+/gi, " ")
    .replace(/(^|[\s"'(])\/v\d+[a-z0-9]*\/[^\s"'<>)]*/gi, "$1")
    .toLowerCase();
}

function parse(raw: string): Parsed {
  const body = parseBody(raw);
  return { status: parseStatus(raw) ?? body.numericCode, codes: body.codes, text: normalizeText(raw) };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const codePatterns = new Map<string, RegExp>();

function codePattern(name: string): RegExp {
  let pattern = codePatterns.get(name);
  if (!pattern) {
    pattern = new RegExp(`(?:^|[^a-z0-9_])${escapeRegExp(name)}(?![a-z0-9_])`);
    codePatterns.set(name, pattern);
  }
  return pattern;
}

// A code counts when the body carries it, or when the text names it: the Go
// client writes "(code: insufficient_quota)" after a message. Only names with
// a separator are looked for in the text; a bare word like "unavailable" is
// too common to mean anything there.
function hasCode(p: Parsed, ...names: string[]): boolean {
  return names.some((name) => p.codes.includes(name) || (/[_:-]/.test(name) && codePattern(name).test(p.text)));
}

type Rule = [UpstreamErrorKind, (p: Parsed) => boolean];

// Failures on the way to the upstream: no HTTP status and no upstream body,
// just Go / OS / Java network errors. Order matters:
// "proxyconnect tcp: ... i/o timeout" is a proxy problem and
// "dial tcp: lookup x: i/o timeout" a DNS one.
const NETWORK_RULES: Rule[] = [
  ["proxy_failed", (p) => /proxyconnect|proxy authentication required|\bsocks ?5?\b|代理连接失败|无法连接到代理/.test(p.text)],
  ["dns_failed", (p) => /no such host|dial tcp: lookup |getaddrinfo|name or service not known|server misbehaving|name resolution|nodename nor servname|unable to resolve host|unknownhostexception|no address associated with hostname|不知道这样的主机/.test(p.text)],
  ["network_unreachable", (p) => /connection refused|actively refused|积极拒绝|network is unreachable|no route to host|unreachable (?:network|host)|failed to connect to|connectexception|无法访问的(?:网络|主机)/.test(p.text)],
  ["connection_dropped", (p) => /connection reset|forcibly closed|强迫关闭|unexpected eof|\beof\b|eofexception|unexpected end of stream|broken pipe|stream error|connection (?:was )?aborted|connection abort|中止了一个已建立的连接/.test(p.text)],
  ["network_timeout", (p) => /deadline exceeded|client\.timeout|awaiting (?:response )?headers|tls handshake timeout|i\/o timeout|timed out|did not properly respond|没有正确答复|连接尝试失败/.test(p.text)],
  ["tls_failed", (p) => /x509|tls: |tls handshake|certificate|\bssl|first record does not look like a tls/.test(p.text)],
  ["network_failed", (p) => /failed to fetch|networkerror|err_connection|econnrefused|\btimeout\b/.test(p.text)],
];

// What the upstream said, most specific first. These win over the status.
const MESSAGE_RULES: Rule[] = [
  // new-api "channel:*" codes: the relay's own channel (its key or route to
  // the provider) failed, not the user's key.
  ["gateway_timeout", (p) => hasCode(p, "channel:response_time_exceeded")],
  ["server_error", (p) => p.codes.some((code) => code.startsWith("channel:")) || /(?:^|[^a-z0-9_])channel:[a-z_]+/.test(p.text)],
  // Before the key: new-api answers 401 "该令牌额度已用尽" for an exhausted token.
  ["insufficient_balance", (p) =>
    hasCode(p, "insufficient_quota", "insufficient_user_quota", "pre_consume_token_quota_failed", "billing_hard_limit_reached", "billing_not_active", "insufficient_balance", "insufficient_credits", "payment_required")
    || /insufficient[ _](?:user )?(?:balance|quota|credits?|funds)|exceeded your current quota|credit balance is too low|quota is not enough|not enough quota|pre-?consumed? quota failed|used all available credits|(?:does not|doesn'?t) have (?:any|enough) credits|out of credits|spending limit|billing hard limit|account is not active|余额不足|额度不足|额度已用尽|额度已用完|配额不足|欠费|预扣费额度失败/.test(p.text)],
  ["invalid_key", (p) =>
    hasCode(p, "invalid_api_key", "incorrect_api_key", "api_key_invalid", "invalid_authentication", "authentication_error", "unauthenticated", "token_expired", "token_invalid")
    || /invalid[ _-]api[ _-]?key|incorrect api key|api key not valid|invalid subscription key|invalid authentication|authentication fail|\binvalid token\b|invalid bearer|无效的令牌|未提供令牌|令牌验证失败|令牌(?:状态不可用|已过期|已被禁用|不存在|无效)|api[ -]?key (?:is )?(?:invalid|expired|revoked|missing|required|not found)|(?:didn'?t|did not) provide an api key|no api key|\bunauthorized\b|身份验证失败|认证失败|鉴权失败|密钥无效|api ?key ?无效/.test(p.text)],
  ["region_blocked", (p) =>
    hasCode(p, "unsupported_country_region_territory", "failed_precondition")
    || /country, region,? or territory not supported|user location is not supported|not available in your (?:country|region|location)|(?:region|country) (?:is )?not supported|不支持.{0,8}(?:地区|国家)|(?:地区|国家).{0,8}不支持/.test(p.text)],
  ["org_verification", (p) => /must be verified to use|verify (?:your )?organization|organization (?:verification|must be verified|is not verified)/.test(p.text)],
  // Relays in front of ChatGPT's image tool send its refusal ("may violate our
  // content policies") as invalid_request_error with their own code; without
  // this rule it would read as a bad request.
  ["content_blocked", (p) =>
    hasCode(p, "moderation_blocked", "content_policy_violation", "content_filter", "sensitive_words_detected", "request_rejected", "response_rejected", "prompt_blocked", "responsibleaipolicyviolation", "image_safety", "upstream_policy_refusal_text")
    || /safety system|rejected by (?:the |our )?safety|content polic(?:y|ies)|content management policy|sensitive words detected|(?:block|finish)_?reason"?\s*[:=]\s*"?(?:safety|prohibited_content|image_safety|blocklist)|内容审核|内容政策|内容安全|敏感词|内容违规|违规内容|请求被策略拒绝|回复被策略中止|审核未通过/.test(p.text)],
  ["permission_denied", (p) =>
    hasCode(p, "permission_denied", "permission-denied", "permission_error", "access_denied", "forbidden")
    || /用户已被封禁|has been banned|account (?:has been )?(?:suspended|disabled|deactivated)|\bip\b.{0,40}not allowed|不在令牌允许访问的列表|只能在指定网段使用|无权访问.{0,24}分组|分组.{0,24}已被弃用|access denied|not authorized|\bforbidden\b/.test(p.text)],
  // A web page where JSON was expected ("invalid character '<'") usually
  // means BASE_URL points at a website rather than an API.
  ["endpoint_unsupported", (p) =>
    hasCode(p, "not_implemented", "api_not_implemented", "unknown_url")
    || /invalid url \(|unknown request url|api not implemented|404 page not found|no route (?:matched|found)|cannot (?:post|get)\b|method not allowed|unsupported endpoint|invalid character '<'|unexpected token '?<|接口不存在|不支持(?:该|此|这个)?接口/.test(p.text)],
  ["payload_too_large", (p) => /request entity too large|payload too large|(?:request )?body (?:is )?too large|(?:image|file) (?:is )?too large|exceeds? the maximum (?:allowed )?(?:file |upload |body )?size|文件过大|图片过大|文件太大|图片太大|超过.{0,8}大小限制/.test(p.text)],
  ["rate_limited", (p) =>
    hasCode(p, "rate_limit_exceeded", "rate_limit_error", "rate_limited", "resource_exhausted", "resource-exhausted", "too_many_requests")
    || /rate[ _-]?limit|too many requests|resource has been exhausted|quota exceeded for metric|requests per (?:min|minute|day)|tokens per min|您已达到(?:总)?请求数限制|请求(?:过于|太)频繁|请求频率|限流|限速|并发.{0,6}(?:上限|限制|过多|超限)/.test(p.text)],
  ["gateway_timeout", (p) =>
    hasCode(p, "deadline_exceeded", "gateway_timeout")
    || /gateway time-?out|a timeout occurred|源站.{0,10}超时|网关超时|上游.{0,6}超时|upstream (?:request )?time(?:d ?)?out/.test(p.text)],
  // Before the model: "the model is overloaded" is about load, not the model.
  ["service_unavailable", (p) =>
    hasCode(p, "overloaded_error", "server_overloaded", "service_unavailable", "engine_overloaded") || p.codes.includes("unavailable")
    || /overloaded|service (?:is )?(?:temporarily )?unavailable|temporarily unavailable|暂时不可用|负载已饱和|at capacity|(?:server|service|system) is busy|系统繁忙|服务繁忙|服务器繁忙|服务器过载/.test(p.text)],
  ["model_unavailable", (p) =>
    hasCode(p, "model_not_found", "model_not_available", "model_price_error", "unknown_model", "invalid_model")
    || /does not exist or you do not have access|\bmodel\b[^.\n]{0,80}?(?:does not exist|not found|is not supported|not supported|not available|not enabled)|is not found for api version|is not a valid model|(?:invalid|unknown) model|no available channel|无可用渠道|未配置模型|找不到.{0,6}模型|模型.{0,16}(?:不存在|不可用|未开放|未配置|未启用)|无权(?:访问|使用)(?:任何)?模型|价格尚未由管理员配置|倍率或价格未配置|has not been priced/.test(p.text)],
  ["server_error", (p) =>
    hasCode(p, "server_error", "internal_error", "do_request_failed", "bad_response_status_code", "bad_response", "empty_response", "get_channel_failed", "api_error") || p.codes.includes("internal")
    || /internal server error|bad gateway|server error|请求上游地址失败|request to the upstream address failed|upstream connect error|服务器内部错误/.test(p.text)],
  ["bad_request", (p) =>
    hasCode(p, "invalid_value", "unsupported_value", "invalid_parameter", "size_not_supported", "prompt_too_long", "prompt_missing", "n_not_within_range", "invalid_image_request", "invalid_image", "invalid_image_format", "bad_request_body", "text_too_long", "invalid_json", "string_above_max_length", "integer_above_max_value")
    || /invalid size|invalid value|unsupported value|supported values are|must be one of|参数错误|参数无效|不支持的尺寸|尺寸不支持/.test(p.text)],
];

// Only the status is left to go on.
const STATUS_RULES: Rule[] = [
  ["insufficient_balance", (p) => p.status === 402],
  ["invalid_key", (p) => p.status === 401],
  ["permission_denied", (p) => p.status === 403],
  ["rate_limited", (p) => p.status === 429],
  ["endpoint_unsupported", (p) => p.status === 404 || p.status === 405 || p.status === 501],
  ["payload_too_large", (p) => p.status === 413],
  ["gateway_timeout", (p) =>
    p.status === 408 || p.status === 504 || p.status === 522 || p.status === 524
    || (p.status !== undefined && p.status >= 500 && /timeout|timed out|deadline exceeded/.test(p.text))],
  ["service_unavailable", (p) => p.status === 503 || p.status === 529],
  ["server_error", (p) => p.status !== undefined && p.status >= 500],
  ["bad_request", (p) =>
    p.status === 400 || p.status === 409 || p.status === 415 || p.status === 422
    || hasCode(p, "invalid_request_error", "invalid_argument", "invalid-argument", "invalid_request")],
];

// Not upstream failures, or already said plainly: a cancelled run, a failed
// download of the finished image.
const LEAVE_AS_IS = /\b(?:context canceled|cancelled|canceled|aborterror)\b|已取消|用户取消|下载上游 url 图片/;

// No status, no upstream body and nothing "returned" (返回): the request
// never got an answer.
function isLocalFailure(p: Parsed): boolean {
  return p.status === undefined && p.codes.length === 0 && !/返回/.test(p.text);
}

// The first rule that matches, or null. The status rules come last and only
// when asked for.
function classify(text: string, byStatus: boolean): { kind: UpstreamErrorKind; parsed: Parsed } | null {
  const parsed = parse(text);
  if (LEAVE_AS_IS.test(parsed.text)) return null;
  const rules = isLocalFailure(parsed) ? [...NETWORK_RULES, ...MESSAGE_RULES] : MESSAGE_RULES;
  const match = rules.find(([, test]) => test(parsed)) ?? (byStatus ? STATUS_RULES.find(([, test]) => test(parsed)) : undefined);
  return match ? { kind: match[0], parsed } : null;
}

// Returns null when nothing matches; callers then show the raw text as is.
export function describeUpstreamError(raw: string | null | undefined): UpstreamErrorInfo | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const found = classify(text, true);
  if (!found) return null;
  const { kind, parsed } = found;
  const copy = COPY[kind];
  return {
    kind,
    title: copy.title,
    hint: copy.hint,
    ...(copy.fix ? { fix: copy.fix } : {}),
    ...(parsed.status ? { status: parsed.status } : {}),
    raw: text,
  };
}

// What the current rules read from the wording of a saved error, leaving the
// status out. Saved texts are cut short, so a kind that rests on the status
// alone may be worse than the one saved with the full text; null then.
export function upstreamErrorKindFromMessage(raw: string | null | undefined): UpstreamErrorKind | null {
  const text = String(raw ?? "").trim();
  return text ? classify(text, false)?.kind ?? null : null;
}

// One line for toasts and notifications: the title, plus the status when
// there is one.
export function upstreamErrorHeadline(info: UpstreamErrorInfo): string {
  return info.status ? `${info.title}（HTTP ${info.status}）` : info.title;
}

// The short name of a kind, e.g. for a breakdown of failures.
export function upstreamErrorKindTitle(kind: UpstreamErrorKind): string {
  return COPY[kind].title;
}

export function isUpstreamErrorKind(value: unknown): value is UpstreamErrorKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(COPY, value);
}

// The HTTP status an error text carries, also when the error itself is not
// one the rules recognize.
export function upstreamErrorStatus(raw: string | null | undefined): number | undefined {
  const text = String(raw ?? "").trim();
  return text ? parse(text).status : undefined;
}
