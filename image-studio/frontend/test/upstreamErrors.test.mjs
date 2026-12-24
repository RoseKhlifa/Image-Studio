import assert from "node:assert/strict";
import test from "node:test";
import { describeUpstreamError, upstreamErrorHeadline, upstreamErrorKindFromMessage } from "../src/lib/upstreamErrors.ts";

// A relay in front of ChatGPT's image tool turns its refusal into an SSE
// error event, after a few empty keep-alive events. The Go client puts the
// message and the code in front, and the raw stream follows.
function policyRefusal(message) {
  const event = JSON.stringify({ error: { type: "invalid_request_error", message, code: "upstream_policy_refusal_text" } });
  return `接口返回错误:${message} (code: upstream_policy_refusal_text, type: invalid_request_error)${"\n\ndata: {}".repeat(6)}\n\nevent: upstream_error\ndata: ${event}\n`;
}
const POLICY_REFUSAL_EN = "We’re so sorry, but the image we created may violate our content policies. If you think we got it wrong, please retry or edit your prompt. (request id: 2026120512345678901234567)";
const POLICY_REFUSAL_ZH = "非常抱歉，生成的图片可能违反了我们的内容政策。如果你认为此判断有误，请重试或修改提示语。 (request id: 2026120512345678901234567)";

// Real error texts as they reach the frontend, grouped by what the user should
// be told. Bodies are copied from provider docs and relay (new-api / one-api)
// sources; the prefixes are the ones the Go client and the remote kernel add.
const CASES = {
  invalid_key: [
    'upstream HTTP 401: {"code":"INVALID_API_KEY","message":"Invalid API key"}',
    '上游返回 HTTP 401: {"code":"INVALID_API_KEY","message":"Invalid API key"}',
    "上游返回 401:Incorrect API key provided: sk-proj-****abcd. You can find your API key at https://platform.openai.com/account/api-keys.",
    "上游 /v1/models 返回 401: Invalid API key",
    '上游返回 HTTP 400: {"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID"}]}}',
    'upstream HTTP 401: {"code":"unauthenticated","error":"Incorrect API key provided"}',
    "上游返回 401:Authentication Fails, Your api key: ****abcd is invalid",
    '上游返回 HTTP 401: {"error":{"message":"无效的令牌 (request id: 20261205123456789012345)","type":"new_api_error","param":"","code":""}}',
    '上游返回 HTTP 401: {"error":{"message":"该令牌已过期","type":"one_api_error"}}',
    '上游返回 HTTP 401: {"error":{"message":"令牌不存在","type":"one_hub_error"}}',
    "websocket handshake failed: HTTP 401: Unauthorized",
    "upstream HTTP 401",
  ],
  insufficient_balance: [
    "上游返回 429:You exceeded your current quota, please check your plan and billing details. For more information on this error, read the docs: https://platform.openai.com/docs/guides/error-codes/api-errors. (code: insufficient_quota)",
    'upstream HTTP 429: {"error":{"message":"You exceeded your current quota, please check your plan and billing details.","type":"insufficient_quota","param":null,"code":"insufficient_quota"}}',
    "💳 上游账户额度不足\n\nYou exceeded your current quota, please check your plan and billing details.",
    '上游返回 HTTP 402: {"error":{"message":"Insufficient Balance","type":"unknown_error","param":null,"code":"invalid_request_error"}}',
    '上游返回 HTTP 403: {"error":{"message":"用户额度不足, 剩余额度: ＄0.001234 (request id: 2026120512345678)","type":"new_api_error","param":"","code":"insufficient_user_quota"}}',
    '上游返回 HTTP 403: {"error":{"message":"预扣费额度失败, 用户剩余额度: ＄0.01, 需要预扣费额度: ＄0.04","type":"new_api_error","code":"insufficient_user_quota"}}',
    '上游返回 HTTP 403: {"error":{"message":"token quota is not enough, token remain quota: ＄0.01, need quota: ＄0.04","type":"new_api_error","code":"pre_consume_token_quota_failed"}}',
    '上游返回 HTTP 401: {"error":{"message":"[sk-abc***xyz] 该令牌额度已用尽 !token.UnlimitedQuota && token.RemainQuota = -123","type":"new_api_error"}}',
    'upstream HTTP 403: {"code":"permission-denied","error":"Your team abc has either used all available credits or reached its monthly spending limit."}',
    "接口返回错误:Your credit balance is too low to access the API. (type: invalid_request_error)",
    "upstream HTTP 402",
  ],
  rate_limited: [
    'upstream HTTP 429: {"error":{"message":"Rate limit reached for gpt-image-1 in organization org-abc on images per min (IPM): Limit 5, Used 5, Requested 1. Please try again in 12s. Visit https://platform.openai.com/account/rate-limits to learn more. You can increase your rate limit by adding a payment method to your account at https://platform.openai.com/account/billing.","type":"requests","param":null,"code":"rate_limit_exceeded"}}',
    "⏱ 上游限速 (rate_limit_exceeded)\n\nRate limit reached for gpt-image-1. Please try again in 20s.",
    'Google Interactions 返回 HTTP 429: {"error":{"code":429,"message":"Quota exceeded for metric: generate_content_free_tier_requests, limit: 10","status":"RESOURCE_EXHAUSTED"}}',
    '上游返回 HTTP 429: {"error":{"code":429,"message":"Resource has been exhausted (e.g. check quota).","status":"RESOURCE_EXHAUSTED"}}',
    '上游返回 HTTP 429: {"error":{"message":"您已达到请求数限制：1分钟内最多请求60次","type":"new_api_error"}}',
    "上游返回 429:Rate Limit Reached",
    "upstream HTTP 429",
  ],
  model_unavailable: [
    "🤷 上游找不到指定模型\n\nThe model `gpt-image-9` does not exist or you do not have access to it.",
    'upstream HTTP 404: {"error":{"message":"The model `gpt-image-9` does not exist or you do not have access to it.","type":"invalid_request_error","param":null,"code":"model_not_found"}}',
    '上游返回 HTTP 503: {"error":{"message":"分组 default 下模型 gpt-image-2 无可用渠道（distributor）","type":"new_api_error","code":"model_not_found"}}',
    '上游返回 HTTP 503: {"error":{"message":"当前分组 default 下对于模型 gpt-image-2 无可用渠道 (request id: 2026120512345678)","type":"one_api_error"}}',
    '上游返回 HTTP 404: {"error":{"message":"当前请求可用的分组中未配置模型 gpt-image-2","type":"new_api_error"}}',
    '上游返回 HTTP 404: {"error":{"code":404,"message":"models/gemini-9-pro is not found for API version v1beta, or is not supported for generateContent.","status":"NOT_FOUND"}}',
    'upstream HTTP 404: {"code":"not-found","error":"The model grok-9-image does not exist."}',
    '上游返回 HTTP 403: {"error":{"message":"该令牌无权使用模型：gpt-image-2","type":"one_api_error"}}',
    "Google Interactions 返回 HTTP 400: model is not enabled (code: INVALID_ARGUMENT)",
  ],
  endpoint_unsupported: [
    "上游 /v1/models 返回 404: 404 page not found",
    "上游 /v1/models 返回 404",
    '上游返回 HTTP 404: {"error":{"message":"Invalid URL (POST /v1/images/generations)","type":"invalid_request_error","param":"","code":""}}',
    '上游返回 HTTP 501: {"error":{"message":"API not implemented","type":"one_api_error","code":"api_not_implemented"}}',
    "上游返回 HTTP 405: Method Not Allowed",
    "解析 Images API 响应失败:invalid character '<' looking for beginning of value",
  ],
  region_blocked: [
    'upstream HTTP 403: {"error":{"code":"unsupported_country_region_territory","message":"Country, region, or territory not supported","param":null,"type":"request_forbidden"}}',
    '上游返回 HTTP 400: {"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}',
  ],
  content_blocked: [
    "🚫 上游内容审核拦截 · 生成被拒",
    "🚫 上游内容政策拦截 (content_policy_violation)",
    "上游返回 400:Your request was rejected by the safety system. If you believe this is an error, contact us at help.openai.com and include the request ID req_abc. (code: moderation_blocked)",
    '上游返回 HTTP 400: {"error":{"message":"sensitive words detected","type":"new_api_error","code":"sensitive_words_detected"}}',
    policyRefusal(POLICY_REFUSAL_EN),
    policyRefusal(POLICY_REFUSAL_ZH),
    // The wording alone is enough, without the relay's code.
    `接口返回错误:${POLICY_REFUSAL_EN} (type: invalid_request_error)`,
  ],
  org_verification: [
    "上游返回 403:Your organization must be verified to use the model `gpt-image-1`. Please go to: https://platform.openai.com/settings/organization/general and click on Verify Organization. If you just verified, it can take up to 15 minutes for access to propagate.",
  ],
  permission_denied: [
    '上游返回 HTTP 403: {"error":{"message":"您的 IP 不在令牌允许访问的列表中","type":"new_api_error","code":"access_denied"}}',
    '上游返回 HTTP 403: {"error":{"message":"用户已被封禁","type":"new_api_error"}}',
    '上游返回 HTTP 403: {"error":{"code":403,"message":"Method doesn\'t allow unregistered callers.","status":"PERMISSION_DENIED"}}',
    "上游返回 HTTP 403: <!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title></head><body>Sorry, you have been blocked</body></html>",
  ],
  payload_too_large: [
    "上游返回 HTTP 413: <html><head><title>413 Request Entity Too Large</title></head><body><center><h1>413 Request Entity Too Large</h1></center><hr><center>nginx</center></body></html>",
  ],
  bad_request: [
    "接口返回错误:Invalid value: '1536x864'. Supported values are: '1024x1024', '1024x1536', '1536x1024', and 'auto'. (code: invalid_value, type: invalid_request_error)",
    'upstream HTTP 400: {"code":"invalid-argument","error":"Temperature must be less than 2 but temperature = 9"}',
    '上游返回 HTTP 400: {"error":{"message":"size not supported","type":"one_api_error","code":"size_not_supported"}}',
    "上游返回 HTTP 400",
  ],
  service_unavailable: [
    'upstream HTTP 503: {"error":{"message":"The engine is currently overloaded, please try again later","type":"server_error"}}',
    '上游返回 HTTP 503: {"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}',
    '上游返回 HTTP 429: {"error":{"message":"当前分组上游负载已饱和，请稍后再试","type":"new_api_error"}}',
    "上游返回 503:Server Overloaded",
    "上游返回 HTTP 503: <html><head><title>503 Service Temporarily Unavailable</title></head></html>",
    "upstream HTTP 503",
  ],
  gateway_timeout: [
    "Cloudflare 524:源站在超时时间内没有返回有效响应。",
    "Cloudflare 504:源站网关超时。",
    "接口返回 504:上游服务超时。",
    "上游返回 HTTP 524: <!DOCTYPE html><html><head><title>api.example.com | 524: A timeout occurred</title></head><body>Error code 524</body></html>",
    "上游返回 HTTP 504: <html><head><title>504 Gateway Time-out</title></head></html>",
    "上游返回 HTTP 522: <html><body>Connection timed out</body></html>",
    '上游返回 HTTP 500: {"error":{"message":"channel response time exceeded","type":"new_api_error","code":"channel:response_time_exceeded"}}',
  ],
  server_error: [
    "上游返回 HTTP 502: <html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>",
    'upstream HTTP 500: {"error":{"message":"The server had an error while processing your request. Sorry about that!","type":"server_error","param":null,"code":null}}',
    '上游返回 HTTP 500: {"error":{"message":"请求上游地址失败","type":"new_api_error","code":"do_request_failed"}}',
    // The relay could not reach its provider: its network, not the user's.
    '上游返回 HTTP 500: {"error":{"message":"Post \\"https://api.openai.com/v1/images/generations\\": dial tcp: lookup api.openai.com: no such host","type":"one_api_error","code":"do_request_failed"}}',
    // The relay's own key for its provider is broken: not the user's key.
    '上游返回 HTTP 500: {"error":{"message":"channel key invalid","type":"new_api_error","code":"channel:invalid_key"}}',
    "上游返回 HTTP 520",
  ],
  dns_failed: [
    'post: Post "https://api.example.top/v1/responses": dial tcp: lookup api.example.top: no such host',
    'Post "https://api.example.top/v1/images/generations": dial tcp: lookup api.example.top on 127.0.0.53:53: read udp 127.0.0.1:5353->127.0.0.53:53: i/o timeout',
    'java.net.UnknownHostException: Unable to resolve host "api.example.top": No address associated with hostname',
  ],
  proxy_failed: [
    'post: Post "https://api.example.top/v1/responses": proxyconnect tcp: dial tcp 127.0.0.1:7890: connectex: No connection could be made because the target machine actively refused it.',
    'Post "https://api.example.top/v1/images/generations": Proxy Authentication Required',
  ],
  network_unreachable: [
    'post: Post "https://127.0.0.1:3000/v1/responses": dial tcp 127.0.0.1:3000: connectex: No connection could be made because the target machine actively refused it.',
    'Post "https://api.example.top/v1/responses": dial tcp 1.2.3.4:443: connect: connection refused',
    'Post "https://api.example.top/v1/responses": dial tcp 1.2.3.4:443: connect: network is unreachable',
  ],
  connection_dropped: [
    'post: Post "https://api.example.top/v1/responses": read tcp 192.168.1.5:50123->1.2.3.4:443: wsarecv: An existing connection was forcibly closed by the remote host.',
    "read response: unexpected EOF",
    'Post "https://api.example.top/v1/images/generations": EOF',
    "read Images API stream: stream error: stream ID 1; INTERNAL_ERROR; received from peer",
  ],
  network_timeout: [
    'post: Post "https://api.example.top/v1/responses": context deadline exceeded',
    'post: Post "https://api.example.top/v1/responses": net/http: timeout awaiting response headers',
    'Post "https://api.example.top/v1/images/generations": net/http: TLS handshake timeout',
    'Post "https://api.example.top/v1/images/generations": dial tcp 1.2.3.4:443: connectex: A connection attempt failed because the connected party did not properly respond after a period of time, or established connection failed because connected host has failed to respond.',
    "多次请求后仍未成功:post: Post \"https://api.example.top/v1/responses\": dial tcp 1.2.3.4:443: i/o timeout",
  ],
  tls_failed: [
    'post: Post "https://api.example.top/v1/responses": tls: failed to verify certificate: x509: certificate signed by unknown authority',
    'Post "https://api.example.top/v1/responses": remote error: tls: handshake failure',
  ],
  network_failed: [
    "TypeError: Failed to fetch",
    "请求失败: TypeError: Failed to fetch",
    "TypeError: NetworkError when attempting to fetch resource.",
    "net::ERR_CONNECTION_REFUSED",
    "net::ERR_CONNECTION_TIMED_OUT",
    "connect ECONNREFUSED 127.0.0.1:18431",
    "Request timeout",
    "timeout",
  ],
};

for (const [kind, samples] of Object.entries(CASES)) {
  test(`recognizes ${kind}`, () => {
    for (const sample of samples) {
      const info = describeUpstreamError(sample);
      assert.equal(info?.kind, kind, `${sample}\n  -> ${info?.kind ?? "null"}`);
      assert.equal(info.raw, sample.trim());
      assert.ok(info.title && info.hint);
    }
  });
}

test("leaves cancellations, local checks and unknown errors alone", () => {
  for (const sample of [
    "",
    null,
    undefined,
    "context canceled",
    "提交失败:context canceled",
    "AbortError",
    "已取消",
    "未配置上游 BASE_URL,请在「设置 → 上游 BASE_URL」中填入兼容 Responses API 的中转站地址",
    "API Key 不能为空",
    "拒绝使用非 TLS 上游,请改用 https 地址",
    "接口返回为空。",
    "接口已返回内容,但没有发现 image_generation_call.result。",
    "下载上游 URL 图片返回 HTTP 404",
    "something went wrong",
  ]) {
    assert.equal(describeUpstreamError(sample), null, String(sample));
  }
});

test("the headline carries the status when there is one", () => {
  const keyError = describeUpstreamError('上游返回 HTTP 401: {"code":"INVALID_API_KEY","message":"Invalid API key"}');
  assert.equal(keyError.status, 401);
  assert.equal(keyError.fix, "upstream");
  assert.equal(upstreamErrorHeadline(keyError), "API Key 无效（HTTP 401）");

  const dns = describeUpstreamError("dial tcp: lookup api.example.top: no such host");
  assert.equal(dns.status, undefined);
  assert.equal(upstreamErrorHeadline(dns), "找不到上游地址");

  // Gemini's status sits in error.code when the text has none.
  const gemini = describeUpstreamError('接口返回错误:{"error":{"code":429,"message":"Resource has been exhausted (e.g. check quota).","status":"RESOURCE_EXHAUSTED"}}');
  assert.equal(gemini.kind, "rate_limited");
  assert.equal(gemini.status, 429);
});

test("a cut-off body is still read", () => {
  const cut = 'upstream HTTP 403: {"error":{"message":"用户额度不足, 剩余额度: ＄0.0012, 需要预扣费额度: ＄0.04 ... (request id: 2026';
  assert.equal(describeUpstreamError(cut)?.kind, "insufficient_balance");
  const codeOnly = 'upstream HTTP 500: {"error":{"type":"new_api_error","code":"insufficient_user_quota","message":"' + "x".repeat(380) + "...";
  assert.equal(describeUpstreamError(codeOnly)?.kind, "insufficient_balance");
});

test("links and request paths in a message do not count as keywords", () => {
  // The rate-limit message links to the billing page; it is still a rate limit.
  assert.equal(describeUpstreamError("上游返回 429:Please try again in 20s. See https://platform.openai.com/account/billing").kind, "rate_limited");
  // "/v1/models" in the probe's text is a path, not a model error.
  assert.equal(describeUpstreamError("上游 /v1/models 返回 404: Not Found").kind, "endpoint_unsupported");
});

test("network_failed copy and HTTP status exclusion", () => {
  const fetchErr = describeUpstreamError("TypeError: Failed to fetch");
  assert.equal(fetchErr?.kind, "network_failed");
  assert.equal(fetchErr?.title, "连不上画图服务");
  assert.equal(fetchErr?.hint, "检查网络，或在「画图服务」里核对服务地址");
  assert.equal(fetchErr?.status, undefined);
  assert.equal(upstreamErrorHeadline(fetchErr), "连不上画图服务");

  // A timeout carrying an HTTP status is an upstream gateway timeout, not a local network failure.
  const httpTimeout = describeUpstreamError("upstream HTTP 504: timeout");
  assert.equal(httpTimeout?.kind, "gateway_timeout");
  assert.equal(httpTimeout?.status, 504);
});

test("a saved error is read again from its wording, not from its status", () => {
  assert.equal(upstreamErrorKindFromMessage(policyRefusal(POLICY_REFUSAL_EN)), "content_blocked");
  assert.equal(upstreamErrorKindFromMessage("post: Post \"https://api.example.top/v1/responses\": context deadline exceeded"), "network_timeout");
  assert.equal(describeUpstreamError("上游返回 HTTP 400").kind, "bad_request");
  assert.equal(upstreamErrorKindFromMessage("上游返回 HTTP 400"), null);
  assert.equal(upstreamErrorKindFromMessage("context canceled"), null);
  assert.equal(upstreamErrorKindFromMessage(""), null);
});
