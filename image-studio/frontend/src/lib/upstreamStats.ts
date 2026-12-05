// 上游统计：把请求记录（upstreamRuns.ts）算成面板上的数字、图表和建议。纯函数，不碰存储。
//
// 口径：
// - 成功率 = 成功 ÷（成功 + 失败）；取消的请求不算进去。
// - 耗时只看成功的请求：从发出请求到出图，不含重试前的等待。
// - 花费 = 成功的请求 × 这个上游、这个尺寸档位的单价；没设单价的记作「未定价」。
// - 一个成功的请求出一张图。
//
// Runs in the Android WebView too (Chrome 70 and up): no Object.fromEntries,
// no String#matchAll, no regex lookbehind.

import { isUpstreamErrorKind, upstreamErrorKindTitle } from "./upstreamErrors.ts";
import { formatMoney, priceOf, type UpstreamPricing } from "./upstreamPricing.ts";
import { UPSTREAM_PRICE_TIERS, upstreamKey, type UpstreamPriceTier, type UpstreamRun } from "./upstreamRuns.ts";

export type StatsRange = "today" | "24h" | "7d" | "30d" | "90d";

export const STATS_RANGES: ReadonlyArray<{ value: StatsRange; label: string; long: string }> = [
  { value: "today", label: "今天", long: "今天" },
  { value: "24h", label: "24 小时", long: "最近 24 小时" },
  { value: "7d", label: "7 天", long: "最近 7 天" },
  { value: "30d", label: "30 天", long: "最近 30 天" },
  { value: "90d", label: "90 天", long: "最近 90 天" },
];

const HOUR_MS = 60 * 60 * 1000;
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export type StatsBucket = {
  start: number;
  end: number;
  // 悬停提示里的完整说明，例如「12月5日 周五」「14:00–15:00」。
  label: string;
  // 横轴上的刻度文字；空字符串表示这一格不标。
  tick: string;
};

export type StatsWindow = {
  range: StatsRange;
  start: number;
  end: number;
  unit: "hour" | "day";
  buckets: StatsBucket[];
};

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function dayLabel(d: Date): string {
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function statsWindow(range: StatsRange, now: number): StatsWindow {
  const buckets: StatsBucket[] = [];
  if (range === "today" || range === "24h") {
    const first = new Date(now);
    if (range === "today") first.setHours(0, 0, 0, 0);
    else {
      first.setMinutes(0, 0, 0);
      first.setTime(first.getTime() - 23 * HOUR_MS);
    }
    for (let i = 0; i < 24; i++) {
      const start = first.getTime() + i * HOUR_MS;
      const d = new Date(start);
      const h = d.getHours();
      const span = `${pad2(h)}:00–${pad2((h + 1) % 24)}:00`;
      buckets.push({
        start,
        end: start + HOUR_MS,
        label: range === "today" ? span : `${dayLabel(d)} ${span}`,
        tick: h % 3 === 0 ? `${pad2(h)}:00` : "",
      });
    }
    return { range, start: buckets[0].start, end: buckets[23].end, unit: "hour", buckets };
  }
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
  const step = days <= 7 ? 1 : days <= 30 ? 5 : 15;
  const first = new Date(now);
  first.setHours(0, 0, 0, 0);
  first.setDate(first.getDate() - (days - 1));
  for (let i = 0; i < days; i++) {
    const d = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);
    const next = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i + 1);
    buckets.push({
      start: d.getTime(),
      end: next.getTime(),
      label: `${dayLabel(d)} ${WEEKDAYS[d.getDay()]}`,
      // 从今天往前数，每隔 step 天标一次，今天总有刻度。
      tick: (days - 1 - i) % step === 0 ? `${d.getMonth() + 1}/${d.getDate()}` : "",
    });
  }
  return { range, start: buckets[0].start, end: buckets[days - 1].end, unit: "day", buckets };
}

// ---------- summaries ----------

export type FailureKindCount = { kind: string; title: string; count: number };

export type StatsSummary = {
  requests: number;
  success: number;
  failure: number;
  cancelled: number;
  // 成功 ÷（成功 + 失败）；都没有时是 null。
  successRate: number | null;
  // 成功请求的耗时中位数和 90 分位，毫秒。
  p50: number | null;
  p90: number | null;
  firstFrameP50: number | null;
  // 涉及几次生图，其中几次在这组里发了不止一个请求（重试过）。
  jobs: number;
  retriedJobs: number;
  cost: number;
  unpricedImages: number;
  failureKinds: FailureKindCount[];
  lastAt: number;
};

export function failureKindTitle(kind: string | undefined): string {
  return kind && isUpstreamErrorKind(kind) ? upstreamErrorKindTitle(kind) : "其他错误";
}

// 线性插值的分位数；sorted 必须从小到大排好。
export function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = (sorted.length - 1) * Math.min(1, Math.max(0, p));
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

function ascending(values: number[]): number[] {
  return values.slice().sort((a, b) => a - b);
}

export function runCost(run: UpstreamRun, pricing: UpstreamPricing): number | undefined {
  return run.outcome === "success" ? priceOf(pricing, upstreamKey(run), run.tier) : undefined;
}

export function summarizeRuns(runs: UpstreamRun[], pricing: UpstreamPricing): StatsSummary {
  let success = 0;
  let failure = 0;
  let cancelled = 0;
  let cost = 0;
  let unpricedImages = 0;
  let lastAt = 0;
  const durations: number[] = [];
  const firstFrames: number[] = [];
  const kinds = new Map<string, number>();
  const jobRequests = new Map<string, number>();
  for (const run of runs) {
    lastAt = Math.max(lastAt, run.at);
    jobRequests.set(run.jobId, (jobRequests.get(run.jobId) ?? 0) + 1);
    if (run.outcome === "success") {
      success += 1;
      durations.push(run.durationMs);
      if (run.firstFrameMs !== undefined) firstFrames.push(run.firstFrameMs);
      const price = runCost(run, pricing);
      if (price === undefined) unpricedImages += 1;
      else cost += price;
    } else if (run.outcome === "failure") {
      failure += 1;
      const kind = run.errorKind || "unknown";
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    } else {
      cancelled += 1;
    }
  }
  const sorted = ascending(durations);
  let retriedJobs = 0;
  jobRequests.forEach((count) => {
    if (count > 1) retriedJobs += 1;
  });
  const failureKinds: FailureKindCount[] = [];
  kinds.forEach((count, kind) => failureKinds.push({ kind, title: failureKindTitle(kind), count }));
  failureKinds.sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
  const finished = success + failure;
  return {
    requests: runs.length,
    success,
    failure,
    cancelled,
    successRate: finished > 0 ? success / finished : null,
    p50: percentile(sorted, 0.5),
    p90: percentile(sorted, 0.9),
    firstFrameP50: percentile(ascending(firstFrames), 0.5),
    jobs: jobRequests.size,
    retriedJobs,
    cost: Math.round(cost * 1e6) / 1e6,
    unpricedImages,
    failureKinds,
    lastAt,
  };
}

// ---------- groups ----------

export type StatsTagTone = "good" | "warn" | "bad" | "info";
export type StatsTag = { label: string; tone: StatsTagTone };

export type TierStats = { finished: number; success: number; successRate: number | null; p50: number | null };

export type UpstreamStatsGroup = StatsSummary & {
  key: string;
  name: string;
  host: string;
  provider: string;
  models: string[];
  // 记录里的渠道已经删掉了。
  removed: boolean;
  tiers: Record<UpstreamPriceTier, TierStats>;
  // 最新的请求里连续失败了几个（取消的跳过），以及其中最多的失败原因。
  failureStreak: number;
  streakKind?: string;
  lastFinishedAt: number;
  // 最近一个有结果的请求是失败的：它的失败原因。
  lastFailureKind?: string;
  tags: StatsTag[];
};

export type ModelStatsGroup = StatsSummary & { key: string; name: string; upstreams: string[] };

export type StatsProfileRef = { id: string; name: string };

function byCountDesc(map: Map<string, number>): string[] {
  const entries: Array<[string, number]> = [];
  map.forEach((count, value) => entries.push([value, count]));
  entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return entries.map((entry) => entry[0]);
}

function tierStats(runs: UpstreamRun[]): Record<UpstreamPriceTier, TierStats> {
  const out = {} as Record<UpstreamPriceTier, TierStats>;
  for (const tier of UPSTREAM_PRICE_TIERS) {
    const inTier = runs.filter((run) => run.tier === tier && run.outcome !== "cancelled");
    const ok = inTier.filter((run) => run.outcome === "success");
    out[tier] = {
      finished: inTier.length,
      success: ok.length,
      successRate: inTier.length > 0 ? ok.length / inTier.length : null,
      p50: percentile(ascending(ok.map((run) => run.durationMs)), 0.5),
    };
  }
  return out;
}

// runs 要新的在前（loadUpstreamRuns 就是这个顺序）。
export function groupRunsByUpstream(
  runs: UpstreamRun[],
  pricing: UpstreamPricing,
  profiles: StatsProfileRef[] = [],
): UpstreamStatsGroup[] {
  const groups = new Map<string, UpstreamRun[]>();
  for (const run of runs) {
    const key = upstreamKey(run);
    const list = groups.get(key);
    if (list) list.push(run);
    else groups.set(key, [run]);
  }
  const out: UpstreamStatsGroup[] = [];
  groups.forEach((list, key) => {
    const newest = list[0];
    const profile = newest.profileId ? profiles.find((item) => item.id === newest.profileId) : undefined;
    const models = new Map<string, number>();
    for (const run of list) if (run.model) models.set(run.model, (models.get(run.model) ?? 0) + 1);
    const finished = list.filter((run) => run.outcome !== "cancelled");
    let failureStreak = 0;
    const streakKinds = new Map<string, number>();
    for (const run of finished) {
      if (run.outcome !== "failure") break;
      failureStreak += 1;
      const kind = run.errorKind || "unknown";
      streakKinds.set(kind, (streakKinds.get(kind) ?? 0) + 1);
    }
    const lastFinished = finished[0];
    out.push({
      ...summarizeRuns(list, pricing),
      key,
      name: profile?.name.trim() || newest.profileName || newest.host || "未命名上游",
      host: newest.host,
      provider: newest.provider,
      models: byCountDesc(models),
      removed: !!newest.profileId && profiles.length > 0 && !profile,
      tiers: tierStats(list),
      failureStreak,
      ...(failureStreak > 0 ? { streakKind: byCountDesc(streakKinds)[0] } : {}),
      lastFinishedAt: lastFinished?.at ?? 0,
      ...(lastFinished?.outcome === "failure" ? { lastFailureKind: lastFinished.errorKind || "unknown" } : {}),
      tags: [],
    });
  });
  out.sort((a, b) => b.requests - a.requests || b.lastAt - a.lastAt);
  return out;
}

export function groupRunsByModel(
  runs: UpstreamRun[],
  pricing: UpstreamPricing,
  upstreamName: (key: string) => string,
): ModelStatsGroup[] {
  const groups = new Map<string, UpstreamRun[]>();
  for (const run of runs) {
    const key = run.model || "（未知模型）";
    const list = groups.get(key);
    if (list) list.push(run);
    else groups.set(key, [run]);
  }
  const out: ModelStatsGroup[] = [];
  groups.forEach((list, key) => {
    const upstreams = new Map<string, number>();
    for (const run of list) {
      const name = upstreamName(upstreamKey(run));
      upstreams.set(name, (upstreams.get(name) ?? 0) + 1);
    }
    out.push({ ...summarizeRuns(list, pricing), key, name: key, upstreams: byCountDesc(upstreams) });
  });
  out.sort((a, b) => b.requests - a.requests || a.name.localeCompare(b.name));
  return out;
}

export type FailureKindGroup = {
  kind: string;
  title: string;
  count: number;
  // 占这批失败请求的比例，0–1。
  share: number;
  // 各上游各失败了几次，多的在前。
  upstreams: Array<{ key: string; count: number }>;
  lastAt: number;
  // 最近一次的报错原文和状态码。
  sample: string;
  status?: number;
};

// 失败的请求按原因分组，多的在前。runs 要新的在前（loadUpstreamRuns 就是这个顺序）。
export function groupFailuresByKind(runs: UpstreamRun[]): FailureKindGroup[] {
  const groups = new Map<string, UpstreamRun[]>();
  let total = 0;
  for (const run of runs) {
    if (run.outcome !== "failure") continue;
    total += 1;
    const kind = run.errorKind || "unknown";
    const list = groups.get(kind);
    if (list) list.push(run);
    else groups.set(kind, [run]);
  }
  const out: FailureKindGroup[] = [];
  groups.forEach((list, kind) => {
    const upstreams = new Map<string, number>();
    for (const run of list) {
      const key = upstreamKey(run);
      upstreams.set(key, (upstreams.get(key) ?? 0) + 1);
    }
    const newest = list[0];
    out.push({
      kind,
      title: failureKindTitle(kind),
      count: list.length,
      share: list.length / total,
      upstreams: byCountDesc(upstreams).map((key) => ({ key, count: upstreams.get(key) ?? 0 })),
      lastAt: newest.at,
      sample: newest.error ?? "",
      ...(newest.status ? { status: newest.status } : {}),
    });
  });
  out.sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
  return out;
}

// ---------- series ----------

export type StatsPoint = {
  success: number;
  failure: number;
  cancelled: number;
  successRate: number | null;
  p50: number | null;
  p90: number | null;
  cost: number;
};

export function bucketRuns(runs: UpstreamRun[], window: StatsWindow, pricing: UpstreamPricing): StatsPoint[] {
  const slots: UpstreamRun[][] = window.buckets.map(() => []);
  for (const run of runs) {
    if (run.at < window.start || run.at >= window.end) continue;
    // 每格长短可能不一（夏令时），按边界找。
    let lo = 0;
    let hi = window.buckets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (window.buckets[mid].start <= run.at) lo = mid;
      else hi = mid - 1;
    }
    slots[lo].push(run);
  }
  return slots.map((list) => {
    const summary = summarizeRuns(list, pricing);
    return {
      success: summary.success,
      failure: summary.failure,
      cancelled: summary.cancelled,
      successRate: summary.successRate,
      p50: summary.p50,
      p90: summary.p90,
      cost: summary.cost,
    };
  });
}

// ---------- insights ----------

export type StatsInsight = {
  id: string;
  tone: StatsTagTone;
  title: string;
  text: string;
  upstreamKey?: string;
  action?: "pricing";
};

export type UpstreamStatsReport = {
  summary: StatsSummary;
  upstreams: UpstreamStatsGroup[];
  models: ModelStatsGroup[];
  insights: StatsInsight[];
};

// 有结果的请求不到这么多，不对这个上游下结论。
export const MIN_JUDGED_REQUESTS = 5;
// 参加「最稳」「最快」「推荐」评比至少要这么多。
export const MIN_RANKED_REQUESTS = 10;
const STABLE_RATE = 0.9;
const RANKED_RATE = 0.8;
const LOW_RATE_BAD = 0.7;
const LOW_RATE_WARN = 0.85;
const SHARE_MIN_COUNT = 3;
const MODERATION_SHARE = 0.08;
const RATE_LIMIT_SHARE = 0.1;
const TIMEOUT_SHARE = 0.1;
const STREAK_DOWN = 3;
const STREAK_FRESH_MS = 2 * HOUR_MS;
const RETRY_SHARE = 0.2;
const SPREAD_RATIO = 2.5;
const SPREAD_MIN_MS = 30_000;
const SPREAD_MIN_SUCCESS = 10;
const TIER_MIN = 5;
const TIER_LOW = 0.7;
const TIER_GAP = 0.2;
// 推荐：按置信下界算，和最稳的差这么多以内都算「差不多稳」。
const SURE_BAND = 0.05;
// 备选：价格不超过推荐的六成才算「省」，中位耗时不超过七成才算「快」。
const CHEAPER_RATIO = 0.6;
const FASTER_RATIO = 0.7;
const ACCOUNT_KINDS = new Set(["invalid_key", "insufficient_balance", "permission_denied", "org_verification", "region_blocked"]);
const TIMEOUT_KINDS = new Set(["gateway_timeout", "network_timeout"]);

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  const seconds = ms / 1000;
  if (seconds < 59.95) return `${seconds.toFixed(1)}s`;
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}m${pad2(total % 60)}s`;
}

export function formatRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return "—";
  const pct = rate * 100;
  if (pct >= 99.95 && rate < 1) return "99.9%";
  return pct === 100 ? "100%" : `${pct.toFixed(1)}%`;
}

export function formatCount(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function kindCount(group: StatsSummary, kinds: Set<string> | string): number {
  return group.failureKinds
    .filter((item) => (typeof kinds === "string" ? item.kind === kinds : kinds.has(item.kind)))
    .reduce((sum, item) => sum + item.count, 0);
}

function share(count: number, group: StatsSummary): number {
  const finished = group.success + group.failure;
  return finished > 0 ? count / finished : 0;
}

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function topKinds(group: StatsSummary, limit = 2): string {
  return group.failureKinds.slice(0, limit).map((item) => `${item.title} ${item.count} 次`).join("、");
}

// 各上游都用得最多的档位；比较快慢和价格都在同一档位里比。
function dominantTier(groups: UpstreamStatsGroup[]): UpstreamPriceTier {
  let best: UpstreamPriceTier = "1K";
  let bestCount = -1;
  for (const tier of UPSTREAM_PRICE_TIERS) {
    const count = groups.reduce((sum, group) => sum + group.tiers[tier].success, 0);
    if (count > bestCount) {
      best = tier;
      bestCount = count;
    }
  }
  return best;
}

function addTag(group: UpstreamStatsGroup, label: string, tone: StatsTagTone): void {
  if (!group.tags.some((tag) => tag.label === label)) group.tags.push({ label, tone });
}

const TONE_ORDER: Record<StatsTagTone, number> = { bad: 0, warn: 1, good: 2, info: 3 };

export function analyzeUpstreams(groups: UpstreamStatsGroup[], pricing: UpstreamPricing, now: number): StatsInsight[] {
  const insights: StatsInsight[] = [];
  const push = (insight: StatsInsight) => insights.push(insight);

  for (const group of groups) {
    group.tags = [];
    const finished = group.success + group.failure;
    const name = group.name;

    if (group.lastFailureKind && ACCOUNT_KINDS.has(group.lastFailureKind)) {
      const title = failureKindTitle(group.lastFailureKind);
      addTag(group, title, "bad");
      push({
        id: `account:${group.key}`,
        tone: "bad",
        title: `${name}：${title}`,
        text: "最近一次请求因为这个失败了。去上游后台看看 Key 和余额，或者先换别的上游。",
        upstreamKey: group.key,
      });
    } else if (group.failureStreak >= STREAK_DOWN && now - group.lastFinishedAt < STREAK_FRESH_MS) {
      addTag(group, "可能故障", "bad");
      push({
        id: `streak:${group.key}`,
        tone: "bad",
        title: `${name} 最近连续失败 ${group.failureStreak} 次`,
        text: `多为「${failureKindTitle(group.streakKind)}」，上游可能在维护或出了故障，先换别的上游。`,
        upstreamKey: group.key,
      });
    }

    if (finished < MIN_JUDGED_REQUESTS) {
      addTag(group, "样本少", "info");
      continue;
    }

    const rate = group.successRate ?? 0;
    if (finished >= MIN_RANKED_REQUESTS && rate < LOW_RATE_WARN) {
      const bad = rate < LOW_RATE_BAD;
      addTag(group, bad ? "成功率低" : "成功率偏低", bad ? "bad" : "warn");
      push({
        id: `rate:${group.key}`,
        tone: bad ? "bad" : "warn",
        title: `${name} 成功率只有 ${formatRate(rate)}`,
        text: group.failureKinds.length > 0 ? `主要失败原因：${topKinds(group)}。` : "失败的请求比较多。",
        upstreamKey: group.key,
      });
    }

    const moderation = kindCount(group, "content_blocked");
    if (moderation >= SHARE_MIN_COUNT && share(moderation, group) >= MODERATION_SHARE) {
      addTag(group, "审核偏严", "warn");
      push({
        id: `moderation:${group.key}`,
        tone: "warn",
        title: `${name} 审核偏严`,
        text: `${pct(share(moderation, group))} 的请求被内容审核拦下。敏感题材可以换个上游试试。`,
        upstreamKey: group.key,
      });
    }

    const limited = kindCount(group, "rate_limited");
    if (limited >= SHARE_MIN_COUNT && share(limited, group) >= RATE_LIMIT_SHARE) {
      addTag(group, "常被限流", "warn");
      push({
        id: `ratelimit:${group.key}`,
        tone: "warn",
        title: `${name} 常被限流`,
        text: `${pct(share(limited, group))} 的请求被限流。调低并发，或者错开高峰再用。`,
        upstreamKey: group.key,
      });
    }

    const timeouts = kindCount(group, TIMEOUT_KINDS);
    if (timeouts >= SHARE_MIN_COUNT && share(timeouts, group) >= TIMEOUT_SHARE) {
      addTag(group, "常超时", "warn");
      push({
        id: `timeout:${group.key}`,
        tone: "warn",
        title: `${name} 经常超时`,
        text: `${pct(share(timeouts, group))} 的请求超时，可能是上游排队，也可能是到上游的网络不稳。`,
        upstreamKey: group.key,
      });
    }

    const big = group.tiers["4K"];
    const smallFinished = group.tiers["1K"].finished + group.tiers["2K"].finished;
    const smallSuccess = group.tiers["1K"].success + group.tiers["2K"].success;
    if (big.finished >= TIER_MIN && big.successRate !== null && big.successRate < TIER_LOW && smallFinished >= TIER_MIN) {
      const smallRate = smallSuccess / smallFinished;
      if (smallRate - big.successRate >= TIER_GAP) {
        addTag(group, "4K 易失败", "warn");
        push({
          id: `tier:${group.key}`,
          tone: "warn",
          title: `${name} 出 4K 容易失败`,
          text: `4K 成功率 ${formatRate(big.successRate)}，1K / 2K 是 ${formatRate(smallRate)}。大图可以先出 2K。`,
          upstreamKey: group.key,
        });
      }
    }

    if (group.success >= SPREAD_MIN_SUCCESS && group.p50 !== null && group.p90 !== null
        && group.p90 >= group.p50 * SPREAD_RATIO && group.p90 - group.p50 >= SPREAD_MIN_MS) {
      addTag(group, "耗时不稳", "info");
      push({
        id: `spread:${group.key}`,
        tone: "info",
        title: `${name} 耗时忽快忽慢`,
        text: `一半的图 ${formatDurationMs(group.p50)} 内出来，但有一成要 ${formatDurationMs(group.p90)} 以上。`,
        upstreamKey: group.key,
      });
    }

    if (group.retriedJobs >= SHARE_MIN_COUNT && group.jobs > 0 && group.retriedJobs / group.jobs >= RETRY_SHARE) {
      addTag(group, "常重试", "info");
      push({
        id: `retry:${group.key}`,
        tone: "info",
        title: `${name} 常要重试`,
        text: `${pct(group.retriedJobs / group.jobs)} 的生图要发不止一次请求才有结果，等待会更久。`,
        upstreamKey: group.key,
      });
    }
  }

  // ----- comparisons: only between upstreams with enough requests -----
  const ranked = groups.filter((group) => group.success + group.failure >= MIN_RANKED_REQUESTS);
  const tier = dominantTier(groups);
  if (ranked.length >= 2) {
    // 「最稳」和推荐用同一把尺子：成功率按样本量打折后比。
    const stable = ranked
      .filter((group) => (group.successRate ?? 0) >= STABLE_RATE)
      .sort((a, b) => wilsonLower(b.success, b.success + b.failure) - wilsonLower(a.success, a.success + a.failure)
        || b.requests - a.requests)[0];
    if (stable) addTag(stable, "最稳", "good");

    const timed = ranked.filter((group) => (group.successRate ?? 0) >= RANKED_RATE
      && group.tiers[tier].success >= 3 && group.tiers[tier].p50 !== null);
    if (timed.length >= 2) {
      timed.sort((a, b) => (a.tiers[tier].p50 ?? 0) - (b.tiers[tier].p50 ?? 0));
      addTag(timed[0], "最快", "good");
    }
  }

  const priced = groups.filter((group) => group.success + group.failure >= MIN_JUDGED_REQUESTS
    && (group.successRate ?? 0) >= RANKED_RATE && priceOf(pricing, group.key, tier) !== undefined);
  if (priced.length >= 2) {
    priced.sort((a, b) => (priceOf(pricing, a.key, tier) ?? 0) - (priceOf(pricing, b.key, tier) ?? 0));
    if ((priceOf(pricing, priced[0].key, tier) ?? 0) < (priceOf(pricing, priced[1].key, tier) ?? 0)) {
      addTag(priced[0], "最省", "good");
    }
  }

  const picks = recommend(groups, pricing, tier);

  if (groups.length > 0 && Object.keys(pricing.prices).length === 0) {
    push({
      id: "pricing",
      tone: "info",
      title: "设置单价，估算花费",
      text: "给每个上游填上 1K / 2K / 4K 的单价，就能算出花了多少、比较哪个更省。",
      action: "pricing",
    });
  }

  for (const group of groups) group.tags.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);
  // 推荐和它的备选放最前，其余按严重程度排，同级保持各上游的顺序。
  const rest = insights
    .map((insight, index) => ({ insight, index }))
    .sort((a, b) => TONE_ORDER[a.insight.tone] - TONE_ORDER[b.insight.tone] || a.index - b.index)
    .map((entry) => entry.insight);
  return [...picks, ...rest];
}

// 成功率的置信下界（威尔逊区间，95%）：样本少时打折多，10 次全成功算不上比 97/100 稳。
export function wilsonLower(success: number, total: number): number {
  if (!(total > 0)) return 0;
  const z = 1.96;
  const z2 = z * z;
  const p = success / total;
  return (p + z2 / (2 * total) - z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / (1 + z2 / total);
}

// 推荐先看稳不稳：成功率按样本量打折后，只在和最稳的差不多稳的上游里再比速度和价格。
// 推荐之外，明显更便宜或明显更快的上游作为备选列在后面，成功率照实写，让人自己取舍。
// 至少两个上游可比才推荐。
function recommend(groups: UpstreamStatsGroup[], pricing: UpstreamPricing, tier: UpstreamPriceTier): StatsInsight[] {
  const ranked = groups.filter((group) => group.success + group.failure >= MIN_RANKED_REQUESTS);
  const candidates = ranked.filter((group) => (group.successRate ?? 0) >= LOW_RATE_WARN
    && !group.tags.some((tag) => tag.tone === "bad"));
  if (ranked.length < 2 || candidates.length === 0) return [];

  const sure = (group: UpstreamStatsGroup) => wilsonLower(group.success, group.success + group.failure);
  const p50Of = (group: UpstreamStatsGroup) => group.tiers[tier].p50 ?? group.p50;
  const priceAt = (group: UpstreamStatsGroup) => priceOf(pricing, group.key, tier);
  const topSure = Math.max(...candidates.map(sure));
  const steady = candidates.filter((group) => sure(group) >= topSure - SURE_BAND);

  const speeds = steady.map(p50Of).filter((value): value is number => value !== null && value > 0);
  const fastest = speeds.length > 0 ? Math.min(...speeds) : 0;
  const allPriced = steady.every((group) => priceAt(group) !== undefined);
  const cheapest = allPriced ? Math.min(...steady.map((group) => priceAt(group) ?? 0)) : 0;
  const score = (group: UpstreamStatsGroup) => {
    const p50 = p50Of(group);
    const speed = fastest > 0 && p50 ? fastest / p50 : 0.5;
    const price = priceAt(group);
    const cost = allPriced && price !== undefined ? (price > 0 ? cheapest / price : 1) : 0;
    return allPriced ? sure(group) * 0.3 + speed * 0.4 + cost * 0.3 : sure(group) * 0.4 + speed * 0.6;
  };
  const best = steady.slice().sort((a, b) => score(b) - score(a) || b.requests - a.requests)[0];
  const bestP50 = p50Of(best);
  const bestPrice = priceAt(best);
  const money = (value: number) => formatMoney(value, pricing.currency);

  const parts = [`成功率 ${formatRate(best.successRate)}`];
  if (bestP50 !== null) parts.push(`${tier} 中位 ${formatDurationMs(bestP50)}`);
  if (bestPrice !== undefined) parts.push(`${tier} 每张 ${money(bestPrice)}`);
  const why = steady.length === 1
    ? "这段时间里它最稳。"
    : allPriced
      ? "和它差不多稳的上游里，速度和价格综合最好。"
      : bestP50 !== null && bestP50 <= fastest
        ? "和它差不多稳的上游里，它出图最快。"
        : "和它差不多稳的上游里，综合最好。";
  const picks: StatsInsight[] = [{
    id: `recommend:${best.key}`,
    tone: "good",
    title: `推荐优先用 ${best.name}`,
    text: `${parts.join("，")}。${why}`,
    upstreamKey: best.key,
  }];

  const others = candidates.filter((group) => group !== best);
  const cheap = bestPrice === undefined ? undefined : others
    .filter((group) => {
      const price = priceAt(group);
      return price !== undefined && price <= bestPrice * CHEAPER_RATIO;
    })
    .sort((a, b) => (priceAt(a) ?? 0) - (priceAt(b) ?? 0) || (b.successRate ?? 0) - (a.successRate ?? 0))[0];
  const quick = bestP50 === null ? undefined : others
    .filter((group) => {
      const p50 = p50Of(group);
      return p50 !== null && p50 <= bestP50 * FASTER_RATIO;
    })
    .sort((a, b) => (p50Of(a) ?? 0) - (p50Of(b) ?? 0) || (b.successRate ?? 0) - (a.successRate ?? 0))[0];
  if (cheap && bestPrice !== undefined) {
    const both = cheap === quick && bestP50 !== null;
    picks.push({
      id: `cheaper:${cheap.key}`,
      tone: "info",
      title: `${both ? "又省又快" : "想省钱"}：${cheap.name}`,
      text: `${tier} 每张 ${money(priceAt(cheap) ?? 0)}（推荐的是 ${money(bestPrice)}）`
        + (both ? `，中位 ${formatDurationMs(p50Of(cheap))}` : "")
        + `，成功率 ${formatRate(cheap.successRate)}。`,
      upstreamKey: cheap.key,
    });
  }
  if (quick && quick !== cheap && bestP50 !== null) {
    picks.push({
      id: `faster:${quick.key}`,
      tone: "info",
      title: `要快：${quick.name}`,
      text: `${tier} 中位 ${formatDurationMs(p50Of(quick))}（推荐的是 ${formatDurationMs(bestP50)}），成功率 ${formatRate(quick.successRate)}。`,
      upstreamKey: quick.key,
    });
  }
  return picks;
}

export function buildUpstreamStatsReport(
  runs: UpstreamRun[],
  options: { pricing: UpstreamPricing; profiles?: StatsProfileRef[]; now: number },
): UpstreamStatsReport {
  const upstreams = groupRunsByUpstream(runs, options.pricing, options.profiles ?? []);
  const insights = analyzeUpstreams(upstreams, options.pricing, options.now);
  const names = new Map(upstreams.map((group) => [group.key, group.name] as [string, string]));
  return {
    summary: summarizeRuns(runs, options.pricing),
    upstreams,
    models: groupRunsByModel(runs, options.pricing, (key) => names.get(key) ?? key),
    insights,
  };
}
