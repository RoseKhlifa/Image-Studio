import assert from "node:assert/strict";
import test from "node:test";
import {
  formatMoney,
  loadUpstreamPricing,
  normalizeUpstreamPricing,
  parsePriceInput,
  priceOf,
  saveUpstreamPricing,
  UPSTREAM_PRICING_KEY,
} from "../src/lib/upstreamPricing.ts";
import {
  analyzeUpstreams,
  bucketRuns,
  buildUpstreamStatsReport,
  formatDurationMs,
  formatRate,
  groupFailuresByKind,
  groupRunsByUpstream,
  percentile,
  statsWindow,
  summarizeRuns,
  wilsonLower,
} from "../src/lib/upstreamStats.ts";
import { FakeStorage } from "./fakeHostLibrary.mjs";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
// 2026-12-05 15:30 local time.
const NOW = new Date(2026, 11, 5, 15, 30).getTime();
const NO_PRICES = { currency: "CNY", prices: {} };

let seq = 0;
function run(profileId, outcome, extra = {}) {
  seq += 1;
  return {
    id: `j${seq}#1`,
    jobId: `j${seq}`,
    at: NOW - seq * MIN,
    durationMs: 30_000,
    outcome,
    attempt: 1,
    profileId,
    profileName: `渠道 ${profileId}`,
    host: `${profileId}.example.com`,
    provider: "openai",
    apiMode: "images",
    model: "gpt-image-2",
    mode: "generate",
    size: "2048x2048",
    tier: "2K",
    quality: "high",
    ...(outcome === "failure" ? { errorKind: "server_error", status: 500 } : {}),
    ...extra,
  };
}

function many(count, profileId, outcome, extra = {}) {
  return Array.from({ length: count }, () => run(profileId, outcome, typeof extra === "function" ? extra() : extra));
}

function newestFirst(runs) {
  return runs.slice().sort((a, b) => b.at - a.at);
}

// ---------- pricing ----------

test("price inputs accept plain and symbol-prefixed numbers", () => {
  assert.equal(parsePriceInput(""), undefined);
  assert.equal(parsePriceInput("  "), undefined);
  assert.equal(parsePriceInput("0.02"), 0.02);
  assert.equal(parsePriceInput("¥0.035"), 0.035);
  assert.equal(parsePriceInput("$ 1"), 1);
  assert.equal(parsePriceInput(".5"), 0.5);
  assert.equal(parsePriceInput("0"), 0);
  assert.equal(parsePriceInput("-1"), null);
  assert.equal(parsePriceInput("abc"), null);
  assert.equal(parsePriceInput("1e3"), null);
});

test("pricing survives a round trip and drops what does not make sense", () => {
  const storage = new FakeStorage();
  assert.deepEqual(loadUpstreamPricing(storage), { currency: "CNY", prices: {}, limits: {} });
  saveUpstreamPricing({
    currency: "USD",
    prices: { "profile:a": { "1K": 0.02, "2K": 0.04 }, "profile:b": {}, "host:x": { "4K": 0.2 } },
  }, storage);
  assert.deepEqual(JSON.parse(storage.getItem(UPSTREAM_PRICING_KEY)), {
    currency: "USD",
    prices: { "profile:a": { "1K": 0.02, "2K": 0.04 }, "host:x": { "4K": 0.2 } },
    limits: {},
  });
  const loaded = loadUpstreamPricing(storage);
  assert.equal(priceOf(loaded, "profile:a", "2K"), 0.04);
  assert.equal(priceOf(loaded, "profile:a", "4K"), undefined);
  assert.deepEqual(normalizeUpstreamPricing({ currency: "EUR", prices: { a: { "1K": -1, "2K": "0.5", "8K": 3 } } }), {
    currency: "CNY",
    prices: { a: { "2K": 0.5 } },
    limits: {},
  });
  storage.setItem(UPSTREAM_PRICING_KEY, "{broken");
  assert.deepEqual(loadUpstreamPricing(storage), { currency: "CNY", prices: {}, limits: {} });
  saveUpstreamPricing({ currency: "CNY", prices: {} }, storage);
  assert.equal(storage.getItem(UPSTREAM_PRICING_KEY), null, "nothing to keep, nothing stored");
});

test("money keeps enough digits to read a unit price", () => {
  assert.equal(formatMoney(0, "CNY"), "¥0");
  assert.equal(formatMoney(0.02, "CNY"), "¥0.02");
  assert.equal(formatMoney(0.035, "CNY"), "¥0.035");
  assert.equal(formatMoney(12.4, "USD"), "$12.40");
  assert.equal(formatMoney(1284.5, "CNY"), "¥1,284.50");
});

// ---------- windows ----------

test("windows cover today by the hour and longer ranges by the day", () => {
  const today = statsWindow("today", NOW);
  assert.equal(today.buckets.length, 24);
  assert.equal(today.start, new Date(2026, 11, 5).getTime());
  assert.equal(today.buckets[15].label, "15:00–16:00");
  assert.deepEqual(today.buckets.filter((b) => b.tick).map((b) => b.tick), ["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00"]);

  const day = statsWindow("24h", NOW);
  assert.equal(day.buckets.length, 24);
  assert.equal(day.buckets[23].start, new Date(2026, 11, 5, 15).getTime());
  assert.equal(day.buckets[0].label, "12月4日 16:00–17:00");

  const week = statsWindow("7d", NOW);
  assert.equal(week.buckets.length, 7);
  assert.equal(week.start, new Date(2026, 10, 29).getTime());
  assert.equal(week.buckets[6].label, "12月5日 周六");
  assert.equal(week.buckets[6].tick, "12/5");

  const quarter = statsWindow("90d", NOW);
  assert.equal(quarter.buckets.length, 90);
  assert.equal(quarter.buckets[89].tick, "12/5", "the latest day always has a tick");
  assert.equal(quarter.buckets.filter((b) => b.tick).length, 6);
});

test("runs land in the bucket they started in", () => {
  const window = statsWindow("today", NOW);
  const runs = [
    run("a", "success", { at: new Date(2026, 11, 5, 9, 59).getTime() }),
    run("a", "failure", { at: new Date(2026, 11, 5, 10, 0).getTime() }),
    run("a", "success", { at: new Date(2026, 11, 5, 10, 30).getTime(), durationMs: 50_000 }),
    run("a", "cancelled", { at: new Date(2026, 11, 5, 10, 31).getTime() }),
    run("a", "success", { at: new Date(2026, 11, 4, 23, 59).getTime() }),
  ];
  const points = bucketRuns(runs, window, { currency: "CNY", prices: { "profile:a": { "2K": 0.04 } } });
  assert.deepEqual(points[9], { success: 1, failure: 0, cancelled: 0, successRate: 1, p50: 30_000, p90: 30_000, cost: 0.04 });
  assert.deepEqual(points[10], { success: 1, failure: 1, cancelled: 1, successRate: 0.5, p50: 50_000, p90: 50_000, cost: 0.04 });
  assert.equal(points.reduce((sum, p) => sum + p.success + p.failure + p.cancelled, 0), 4, "yesterday's run is outside");
});

// ---------- summaries ----------

test("summaries count rates without cancels and time only successes", () => {
  assert.equal(percentile([], 0.5), null);
  assert.equal(percentile([10, 20, 30, 40], 0.5), 25);
  assert.equal(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 0.9), 91);
  const runs = [
    run("a", "success", { durationMs: 20_000, firstFrameMs: 4_000, jobId: "x" }),
    run("a", "failure", { durationMs: 1_000, jobId: "x" }),
    run("a", "success", { durationMs: 40_000, tier: "4K" }),
    run("a", "cancelled"),
    run("a", "failure", { errorKind: "rate_limited", status: 429 }),
    run("a", "failure", { errorKind: "rate_limited", status: 429 }),
  ];
  const pricing = { currency: "CNY", prices: { "profile:a": { "2K": 0.04 } } };
  const summary = summarizeRuns(runs, pricing);
  assert.equal(summary.requests, 6);
  assert.equal(summary.success, 2);
  assert.equal(summary.failure, 3);
  assert.equal(summary.cancelled, 1);
  assert.equal(summary.successRate, 0.4);
  assert.equal(summary.p50, 30_000);
  assert.equal(summary.firstFrameP50, 4_000);
  assert.equal(summary.cost, 0.04);
  assert.equal(summary.unpricedImages, 1, "no 4K price set");
  assert.equal(summary.jobs, 5);
  assert.equal(summary.retriedJobs, 1);
  assert.deepEqual(summary.failureKinds.map((k) => [k.kind, k.title, k.count]), [
    ["rate_limited", "请求太频繁", 2],
    ["server_error", "上游服务出错", 1],
  ]);
});

test("groups follow the current profile name and notice removed profiles", () => {
  const runs = newestFirst([...many(3, "a", "success"), ...many(2, "gone", "success"), run("", "success", { host: "raw.example.com", profileName: "" })]);
  const groups = groupRunsByUpstream(runs, NO_PRICES, [{ id: "a", name: "改过名的渠道" }]);
  const byKey = new Map(groups.map((g) => [g.key, g]));
  assert.equal(byKey.get("profile:a").name, "改过名的渠道");
  assert.equal(byKey.get("profile:a").removed, false);
  assert.equal(byKey.get("profile:gone").name, "渠道 gone");
  assert.equal(byKey.get("profile:gone").removed, true);
  assert.equal(byKey.get("host:raw.example.com").name, "raw.example.com");
  assert.equal(groups[0].key, "profile:a", "busiest first");
});

// ---------- insights ----------

function tagsOf(groups, key) {
  return groups.find((g) => g.key === key).tags.map((t) => t.label);
}

test("the steadier, faster and cheaper upstreams are tagged and one is recommended", () => {
  seq = 0;
  const runs = newestFirst([
    ...many(19, "steady", "success", { durationMs: 40_000 }),
    run("steady", "failure"),
    ...many(17, "fast", "success", { durationMs: 20_000 }),
    ...many(3, "fast", "failure"),
  ]);
  const pricing = { currency: "CNY", prices: { "profile:steady": { "2K": 0.05 }, "profile:fast": { "2K": 0.025 } } };
  const groups = groupRunsByUpstream(runs, pricing);
  const insights = analyzeUpstreams(groups, pricing, NOW);
  assert.deepEqual(tagsOf(groups, "profile:steady"), ["最稳"]);
  assert.deepEqual(tagsOf(groups, "profile:fast"), ["最快", "最省"]);
  // 95% 对 85%：快和省换不来稳，推荐稳的，又快又省的那个列成备选。
  assert.deepEqual(insights.slice(0, 2).map((i) => [i.id, i.tone, i.title]), [
    ["recommend:profile:steady", "good", "推荐优先用 渠道 steady"],
    ["cheaper:profile:fast", "info", "又省又快：渠道 fast"],
  ]);
  assert.equal(insights[0].text, "成功率 95.0%，2K 中位 40.0s，2K 每张 ¥0.05。这段时间里它最稳。");
  assert.equal(insights[1].text, "2K 每张 ¥0.025（推荐的是 ¥0.05），中位 20.0s，成功率 85.0%。");
  assert.ok(!insights.some((i) => i.id.startsWith("faster:")), "one upstream is listed once");
});

test("a fast upstream that fails more does not beat a reliable one", () => {
  seq = 0;
  const runs = newestFirst([
    ...many(148, "official", "success", { durationMs: 40_000 }),
    ...many(2, "official", "failure"),
    ...many(94, "relay", "success", { durationMs: 45_000 }),
    ...many(6, "relay", "failure"),
    ...many(90, "gemini", "success", { durationMs: 20_000 }),
    ...many(10, "gemini", "failure", { errorKind: "content_blocked", status: 400 }),
  ]);
  const pricing = { currency: "CNY", prices: { "profile:official": { "2K": 0.3 }, "profile:relay": { "2K": 0.1 } } };
  const groups = groupRunsByUpstream(runs, pricing);
  const insights = analyzeUpstreams(groups, pricing, NOW);
  assert.ok(tagsOf(groups, "profile:official").includes("最稳"));
  assert.ok(tagsOf(groups, "profile:gemini").includes("最快"));
  assert.deepEqual(insights.slice(0, 3).map((i) => i.title), [
    "推荐优先用 渠道 official",
    "想省钱：渠道 relay",
    "要快：渠道 gemini",
  ]);
  assert.equal(insights[1].text, "2K 每张 ¥0.10（推荐的是 ¥0.30），成功率 94.0%。");
  assert.equal(insights[2].text, "2K 中位 20.0s（推荐的是 40.0s），成功率 90.0%。");
});

test("among upstreams that are about as steady, the faster one is recommended", () => {
  seq = 0;
  const runs = newestFirst([
    ...many(100, "slow", "success", { durationMs: 40_000 }),
    ...many(99, "quick", "success", { durationMs: 20_000 }),
    run("quick", "failure"),
  ]);
  const insights = analyzeUpstreams(groupRunsByUpstream(runs, NO_PRICES), NO_PRICES, NOW);
  assert.equal(insights[0].title, "推荐优先用 渠道 quick");
  assert.equal(insights[0].text, "成功率 99.0%，2K 中位 20.0s。和它差不多稳的上游里，它出图最快。");
});

test("the success-rate floor discounts small samples", () => {
  assert.equal(wilsonLower(0, 0), 0);
  assert.ok(wilsonLower(10, 10) < wilsonLower(97, 100), "10 out of 10 proves less than 97 out of 100");
  assert.ok(wilsonLower(95, 100) < wilsonLower(96, 100));
  assert.ok(Math.abs(wilsonLower(97, 100) - 0.9155) < 0.001);
});

test("problems are named: outages, account trouble, moderation, rate limits and 4K", () => {
  seq = 0;
  const down = [...many(3, "down", "failure", { errorKind: "service_unavailable", status: 503 }), ...many(10, "down", "success")];
  const broke = [run("broke", "failure", { errorKind: "insufficient_balance", status: 402 }), ...many(2, "broke", "success")];
  const strict = [...many(4, "strict", "failure", { errorKind: "content_blocked", status: 400 }), ...many(16, "strict", "success")];
  const busy = [...many(4, "busy", "failure", { errorKind: "rate_limited", status: 429 }), ...many(16, "busy", "success")];
  const big = [
    ...many(4, "big", "failure", { tier: "4K", errorKind: "gateway_timeout", status: 524 }),
    ...many(2, "big", "success", { tier: "4K" }),
    ...many(14, "big", "success", { tier: "2K" }),
  ];
  const runs = newestFirst([...down, ...broke, ...strict, ...busy, ...big]);
  const groups = groupRunsByUpstream(runs, NO_PRICES);
  const insights = analyzeUpstreams(groups, NO_PRICES, NOW);

  assert.deepEqual(tagsOf(groups, "profile:down"), ["可能故障", "成功率偏低"], "bad tags sort before warnings");
  assert.deepEqual(tagsOf(groups, "profile:broke"), ["余额或额度不足", "样本少"]);
  assert.ok(tagsOf(groups, "profile:strict").includes("审核偏严"));
  assert.ok(tagsOf(groups, "profile:busy").includes("常被限流"));
  assert.ok(tagsOf(groups, "profile:big").includes("4K 易失败"));
  assert.ok(tagsOf(groups, "profile:big").includes("常超时"));

  const titles = insights.map((i) => i.title);
  assert.ok(titles.includes("渠道 down 最近连续失败 3 次"));
  assert.ok(titles.includes("渠道 broke：余额或额度不足"));
  assert.ok(insights.findIndex((i) => i.tone === "bad") < insights.findIndex((i) => i.tone === "warn"), "worst first");
  const outage = insights.find((i) => i.id === "streak:profile:down");
  assert.match(outage.text, /上游暂时不可用/);
  const pricingHint = insights.find((i) => i.action === "pricing");
  assert.ok(pricingHint, "no prices yet: suggest setting them");
});

test("an old outage is not reported as current", () => {
  seq = 0;
  const runs = newestFirst([
    ...many(3, "a", "failure", { at: NOW - 5 * HOUR }),
    ...many(10, "a", "success", { at: NOW - 6 * HOUR }),
  ]);
  const groups = groupRunsByUpstream(runs, NO_PRICES);
  analyzeUpstreams(groups, NO_PRICES, NOW);
  assert.ok(!tagsOf(groups, "profile:a").includes("可能故障"));
});

test("small samples are not judged and a single upstream is not ranked", () => {
  seq = 0;
  const groups = groupRunsByUpstream(newestFirst([...many(2, "few", "failure"), ...many(30, "solo", "success")]), NO_PRICES);
  const insights = analyzeUpstreams(groups, NO_PRICES, NOW);
  assert.deepEqual(tagsOf(groups, "profile:few"), ["样本少"]);
  assert.deepEqual(tagsOf(groups, "profile:solo"), []);
  assert.ok(!insights.some((i) => i.id.startsWith("recommend:")));
});

test("the report ties it together", () => {
  seq = 0;
  const runs = newestFirst([...many(12, "a", "success", { model: "gpt-image-2" }), ...many(3, "b", "success", { model: "imagen-4" })]);
  const report = buildUpstreamStatsReport(runs, { pricing: NO_PRICES, profiles: [{ id: "a", name: "A" }, { id: "b", name: "B" }], now: NOW });
  assert.equal(report.summary.requests, 15);
  assert.deepEqual(report.upstreams.map((g) => g.name), ["A", "B"]);
  assert.deepEqual(report.models.map((m) => [m.name, m.upstreams]), [["gpt-image-2", ["A"]], ["imagen-4", ["B"]]]);
});

test("failures are grouped by cause with the upstreams that hit them", () => {
  seq = 0;
  const runs = newestFirst([
    ...many(3, "a", "failure", { errorKind: "rate_limited", status: 429, error: "429 Too Many Requests" }),
    ...many(1, "b", "failure", { errorKind: "rate_limited", status: 429, error: "429 slow down" }),
    ...many(2, "b", "failure", { errorKind: "content_blocked", status: 400, error: "moderation_blocked" }),
    ...many(1, "a", "failure", { errorKind: undefined, status: undefined, error: "something odd" }),
    ...many(5, "a", "success"),
    ...many(2, "a", "cancelled"),
  ]);
  const groups = groupFailuresByKind(runs);
  assert.deepEqual(
    groups.map((g) => [g.kind, g.title, g.count, g.share, g.upstreams.map((u) => `${u.key}:${u.count}`)]),
    [
      ["rate_limited", "请求太频繁", 4, 4 / 7, ["profile:a:3", "profile:b:1"]],
      ["content_blocked", "内容被审核拦截", 2, 2 / 7, ["profile:b:2"]],
      ["unknown", "其他错误", 1, 1 / 7, ["profile:a:1"]],
    ],
  );
  // 最近一次：a 的三条先生成，时间最新。
  assert.equal(groups[0].sample, "429 Too Many Requests");
  assert.equal(groups[0].status, 429);
  assert.equal(groups[2].status, undefined);
  assert.deepEqual(groupFailuresByKind(many(3, "a", "success")), []);
});

test("durations and rates read naturally", () => {
  assert.equal(formatDurationMs(null), "—");
  assert.equal(formatDurationMs(8_420), "8.4s");
  assert.equal(formatDurationMs(59_940), "59.9s");
  assert.equal(formatDurationMs(59_960), "1m00s");
  assert.equal(formatDurationMs(125_000), "2m05s");
  assert.equal(formatRate(null), "—");
  assert.equal(formatRate(1), "100%");
  assert.equal(formatRate(0.9996), "99.9%");
  assert.equal(formatRate(0.962), "96.2%");
});
