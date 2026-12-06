import assert from "node:assert/strict";
import test from "node:test";
import {
  createUpstreamRunTracker,
  failureFields,
  normalizeUpstreamRun,
  priceTierForSize,
  upstreamHost,
  upstreamKey,
} from "../src/lib/upstreamRuns.ts";

const PRIMARY = {
  profileId: "p-main",
  profileName: "主渠道",
  host: "relay.example.com",
  provider: "openai",
  apiMode: "images",
  model: "gpt-image-2",
};
const BACKUP = {
  profileId: "p-backup",
  profileName: "备用渠道",
  host: "backup.example.com",
  provider: "openai",
  apiMode: "responses",
  model: "gpt-image-2",
};

function tracker(overrides = {}) {
  return createUpstreamRunTracker({
    jobId: "job1",
    primary: PRIMARY,
    fallback: BACKUP,
    mode: "generate",
    size: "2048x2048",
    quality: "high",
    ...overrides,
  });
}

test("a first-try success is one request with its duration and first frame", () => {
  const t = tracker();
  t.onLog("[Images API] 第 1/3 次请求...", 1_000);
  t.onPreview(4_000);
  t.onPreview(6_000);
  const runs = t.succeed(31_000);
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0], {
    ...PRIMARY,
    id: "job1#1",
    jobId: "job1",
    at: 1_000,
    durationMs: 30_000,
    firstFrameMs: 3_000,
    outcome: "success",
    attempt: 1,
    mode: "generate",
    size: "2048x2048",
    tier: "2K",
    quality: "high",
  });
  assert.deepEqual(t.succeed(40_000), [], "a job is only counted once");
});

// Lines in the order the Go client writes them (client.go): the reason, then
// the retry line, then the next attempt.
test("automatic retries become one failed request each, with the logged reason", () => {
  const t = tracker();
  t.onLog("第 1/3 次请求...", 0);
  t.onLog("上游返回 HTTP 503: {\"error\":{\"message\":\"Service Unavailable\",\"type\":\"server_error\"}}", 8_000);
  t.onLog("5 秒后自动重试...", 8_000);
  t.onLog("第 2/3 次请求...", 13_000);
  t.onLog("upstream stream ended early: unexpected EOF", 20_000);
  t.onLog("这是可重试错误,5 秒后自动重试...", 20_000);
  t.onLog("第 3/3 次请求...", 25_000);
  const runs = t.succeed(65_000);
  assert.deepEqual(runs.map((r) => [r.attempt, r.outcome, r.at, r.durationMs]), [
    [1, "failure", 0, 8_000],
    [2, "failure", 13_000, 7_000],
    [3, "success", 25_000, 40_000],
  ]);
  assert.equal(runs[0].errorKind, "service_unavailable");
  assert.equal(runs[0].status, 503);
  assert.match(runs[0].error, /Service Unavailable/);
  assert.equal(runs[1].errorKind, "connection_dropped");
  assert.equal(runs[2].errorKind, undefined);
  assert.deepEqual(runs.map((r) => r.id), ["job1#1", "job1#2", "job1#3"]);
});

// remote-kernel/index.ts logs the size repair and then the same attempt number
// again; the Go client moves on to the next number. Both are a new request.
test("a request resent with a repaired size counts as a separate request", () => {
  for (const second of ["[Images API] 第 1/3 次请求...", "[Images API] 第 2/3 次请求..."]) {
    const t = tracker({ size: "3840x2160" });
    t.onLog("[Images API] 第 1/3 次请求...", 0);
    t.onLog("检测到上游拒绝当前尺寸 3840x2160，自动改为最近合法尺寸 3840x2144 后重试一次...", 2_000);
    t.onLog(second, 2_000);
    const runs = t.succeed(50_000);
    assert.deepEqual(runs.map((r) => [r.attempt, r.outcome, r.tier]), [[1, "failure", "4K"], [2, "success", "4K"]]);
    assert.match(runs[0].error, /拒绝当前尺寸/);
  }
});

test("after the switch to the backup upstream, requests belong to the backup", () => {
  const t = tracker();
  t.onLog("[Images API] 第 1/2 次请求...", 0);
  t.onLog("上游返回 HTTP 429: {\"error\":{\"code\":\"rate_limit_exceeded\",\"message\":\"Rate limit reached\"}}", 1_000);
  t.onLog("5 秒后自动重试...", 1_000);
  t.onLog("[Images API] 第 2/2 次请求...", 6_000);
  t.onLog("上游返回 HTTP 429: {\"error\":{\"code\":\"rate_limit_exceeded\",\"message\":\"Rate limit reached\"}}", 7_000);
  t.onLog("主上游自动重试失败，切换到备用上游再试一次...", 7_000);
  t.onLog("第 1/2 次请求...", 7_100);
  const runs = t.succeed(47_100);
  assert.deepEqual(
    runs.map((r) => [r.profileId, r.attempt, r.outcome, r.fallback ?? false, r.errorKind ?? ""]),
    [
      ["p-main", 1, "failure", false, "rate_limited"],
      ["p-main", 2, "failure", false, "rate_limited"],
      ["p-backup", 1, "success", true, ""],
    ],
  );
  assert.equal(runs[2].apiMode, "responses");
  assert.equal(runs[2].durationMs, 40_000);
});

test("the final error closes the open request with the error event's text", () => {
  const t = tracker();
  t.onLog("[Images API] 第 1/1 次请求...", 0);
  const runs = t.fail('上游返回 HTTP 401: {"code":"INVALID_API_KEY","message":"Invalid API key"}', 900);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].outcome, "failure");
  assert.equal(runs[0].errorKind, "invalid_key");
  assert.equal(runs[0].status, 401);
  assert.equal(runs[0].durationMs, 900);
});

test("a cancelled request is kept as cancelled, a cancel between retries adds nothing", () => {
  const during = tracker();
  during.onLog("第 1/3 次请求...", 0);
  assert.deepEqual(during.fail("context canceled", 4_000).map((r) => r.outcome), ["cancelled"]);

  const between = tracker();
  between.onLog("第 1/3 次请求...", 0);
  between.onLog("上游返回 HTTP 502: Bad Gateway", 3_000);
  between.onLog("5 秒后自动重试...", 3_000);
  assert.deepEqual(between.fail("context canceled", 4_000).map((r) => r.outcome), ["failure"]);
});

test("failures before any request are not the upstream's", () => {
  const t = tracker({ mode: "edit" });
  assert.deepEqual(t.fail("加载源图片 a.png 失败:open a.png: no such file", 10), []);
  const submit = tracker();
  assert.deepEqual(submit.fail("提交失败:Images API 已达到并发限制 2,请等待当前任务完成后再提交", 10), []);
});

test("saving the image locally can fail after the upstream delivered it", () => {
  const t = tracker();
  t.onLog("[Images API] 第 1/3 次请求...", 0);
  const runs = t.fail("保存结果图片失败:open images/a.png: disk full", 30_000);
  assert.deepEqual(runs.map((r) => [r.outcome, r.errorKind]), [["success", undefined]]);
});

test("a result without a logged request still counts as one request", () => {
  const runs = tracker().succeed(5_000);
  assert.deepEqual(runs.map((r) => [r.attempt, r.outcome, r.at, r.durationMs]), [[1, "success", 5_000, 0]]);
});

test("price tiers follow the requested size", () => {
  assert.equal(priceTierForSize("1024x1024"), "1K");
  assert.equal(priceTierForSize("1536x1024"), "1K");
  assert.equal(priceTierForSize("auto"), "1K");
  assert.equal(priceTierForSize(""), "1K");
  assert.equal(priceTierForSize("2048x1152"), "2K");
  assert.equal(priceTierForSize("2048x2048"), "2K");
  assert.equal(priceTierForSize("2880x2880"), "4K");
  assert.equal(priceTierForSize("3840x2160"), "4K");
  assert.equal(priceTierForSize("4k"), "4K");
  assert.equal(priceTierForSize("2K"), "2K");
});

test("hosts and keys identify an upstream", () => {
  assert.equal(upstreamHost("https://relay.example.com:8443/v1"), "relay.example.com:8443");
  assert.equal(upstreamHost("relay.example.com/v1"), "relay.example.com");
  assert.equal(upstreamHost(""), "");
  assert.equal(upstreamKey({ profileId: "p1", host: "a" }), "profile:p1");
  assert.equal(upstreamKey({ profileId: "", host: "a" }), "host:a");
});

test("failure fields keep unknown errors and their status, and cut long texts", () => {
  assert.deepEqual(failureFields("上游返回 HTTP 418: teapot"), {
    errorKind: "unknown",
    status: 418,
    error: "上游返回 HTTP 418: teapot",
  });
  const long = failureFields(`上游返回 HTTP 500: ${"x".repeat(1000)}`);
  assert.equal(long.errorKind, "server_error");
  assert.ok(long.error.length <= 301);
  assert.deepEqual(failureFields(""), { errorKind: "unknown" });
});

test("failures saved by an earlier version are read with the current rules", () => {
  const saved = (fields) => normalizeUpstreamRun({ id: "j1#1", jobId: "j1", at: 1_733_312_345_678, outcome: "failure", size: "1024x1024", ...fields });
  // v1.7.0 took this refusal for a bad request.
  const refusal = failureFields(
    "接口返回错误:We’re so sorry, but the image we created may violate our content policies. If you think we got it wrong, please retry or edit your prompt. (request id: 2026120512345678901234567) (code: upstream_policy_refusal_text, type: invalid_request_error)"
      + "\n\ndata: {}".repeat(6),
  );
  assert.ok(refusal.error.endsWith("…"), "the saved text is cut short");
  assert.equal(saved({ ...refusal, errorKind: "bad_request" }).errorKind, "content_blocked");
  // The status alone does not overrule what was saved from the full text.
  assert.equal(saved({ errorKind: "content_blocked", status: 400, error: '上游返回 HTTP 400: {"error":{"message":"' }).errorKind, "content_blocked");
  // Nothing to go on: the saved kind stays.
  assert.equal(saved({ errorKind: "rate_limited", error: "something odd" }).errorKind, "rate_limited");
  assert.equal(saved({}).errorKind, "unknown");
});
