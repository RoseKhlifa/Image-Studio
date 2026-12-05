// 每个发往上游的生图请求记一条，给「上游统计」面板用：成功率、耗时、花费和请求日志都从这里算。
//
// 一次生图可能发出好几个请求：自动重试、尺寸被拒后换尺寸重发、主上游失败后切到备用上游。
// 内核不单独报告每个请求，只写日志，所以这里按日志行切分：
//   「第 N/M 次请求...」        一个请求开始
//   「…秒后自动重试...」         上一个请求失败，前一行日志是失败原因
//   「…切换到备用上游…」         主上游的最后一个请求失败，之后的请求发往备用上游
// Go 客户端和 remote-kernel 都写这几行；改日志措辞时要同步改这里和
// test/upstreamRuns.test.mjs。
//
// Runs in the Android WebView too (Chrome 70 and up): no String#matchAll, no
// regex lookbehind.

import { deriveResolutionPreset } from "../components/panel/sizeCapabilities.ts";
import { describeUpstreamError, upstreamErrorStatus } from "./upstreamErrors.ts";

export type UpstreamRunOutcome = "success" | "failure" | "cancelled";
export type UpstreamPriceTier = "1K" | "2K" | "4K";
export const UPSTREAM_PRICE_TIERS: readonly UpstreamPriceTier[] = ["1K", "2K", "4K"];

// 请求发往哪个上游。profileName 记的是当时的名字，渠道改名或删掉以后日志里仍能认出来。
export type UpstreamTarget = {
  profileId: string;
  profileName: string;
  host: string;
  provider: string;
  apiMode: string;
  model: string;
};

export type UpstreamRun = UpstreamTarget & {
  id: string;
  // 同一次生图发出的请求共用一个 jobId。
  jobId: string;
  // 请求开始的时间，Unix 毫秒。
  at: number;
  // 从发出请求到出图（或失败）用了多久，不含重试前的等待。
  durationMs: number;
  // 流式请求收到第一张预览图用了多久。
  firstFrameMs?: number;
  outcome: UpstreamRunOutcome;
  // 这次生图里发往同一个上游的第几个请求，1 是第一次。
  attempt: number;
  // 主上游失败后发往备用上游的请求。
  fallback?: boolean;
  mode: "generate" | "edit";
  size: string;
  tier: UpstreamPriceTier;
  quality: string;
  // 失败原因，见 upstreamErrors.ts；认不出来是 "unknown"。
  errorKind?: string;
  status?: number;
  // 报错原文的开头。
  error?: string;
};

const ERROR_TEXT_LIMIT = 300;
const REQUEST_LINE = /第\s*\d+\s*\/\s*\d+\s*次请求/;
const RETRY_LINE = /秒后自动重试/;
const FALLBACK_LINE = /切换到备用上游/;
// 用户取消：和 studioStore 判断取消用的是同一条规则。
export const CANCELLED_RUN_MESSAGE = /\b(?:context canceled|cancelled|canceled|AbortError)\b|已取消|用户取消/i;
// 上游已经出图，之后在本地存图、合成蒙版时失败：这个请求对上游来说是成功的，也照常计费。
const LOCAL_FAILURE_AFTER_IMAGE = /保存结果图片失败|登记本地图片失败|保护蒙版外原图失败|处理结果失败/;

// 价格档位按请求的尺寸算：长边约 1K、2K、4K。auto 由上游决定，按 1K 计。
export function priceTierForSize(size: string): UpstreamPriceTier {
  const value = String(size || "").trim();
  const named = /^([124])k$/i.exec(value);
  if (named) return `${named[1]}K` as UpstreamPriceTier;
  const preset = deriveResolutionPreset(value as never);
  if (preset === "4k") return "4K";
  if (preset === "2k") return "2K";
  return "1K";
}

export function upstreamHost(baseURL: string): string {
  const value = String(baseURL || "").trim();
  if (!value) return "";
  try {
    return new URL(value).host;
  } catch {
    return value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[/?#]/)[0] ?? "";
  }
}

// 统计按这个键把请求归到同一个上游：有渠道 id 用 id，没有就用地址。
export function upstreamKey(run: Pick<UpstreamRun, "profileId" | "host">): string {
  return run.profileId ? `profile:${run.profileId}` : `host:${run.host}`;
}

export function failureFields(message: string): Pick<UpstreamRun, "errorKind" | "status" | "error"> {
  const text = String(message || "").trim();
  const info = text ? describeUpstreamError(text) : null;
  const status = info?.status ?? upstreamErrorStatus(text);
  return {
    errorKind: info?.kind ?? "unknown",
    ...(status ? { status } : {}),
    ...(text ? { error: text.length > ERROR_TEXT_LIMIT ? `${text.slice(0, ERROR_TEXT_LIMIT)}…` : text } : {}),
  };
}

export type UpstreamRunTrackerInit = {
  jobId: string;
  primary: UpstreamTarget;
  fallback?: UpstreamTarget | null;
  mode: "generate" | "edit";
  size: string;
  quality: string;
};

export type UpstreamRunTracker = {
  onLog(line: string, now?: number): void;
  onPreview(now?: number): void;
  // 出图：返回这次生图的全部请求。之后再调用返回空数组。
  succeed(now?: number): UpstreamRun[];
  // 失败或取消。还没发出请求就失败（本地校验、读源图）不算上游的请求，不记。
  fail(message: string, now?: number): UpstreamRun[];
};

type OpenRequest = {
  at: number;
  attempt: number;
  firstFrameAt?: number;
  // 这个请求开始以后最近的一行普通日志：请求失败时它就是失败原因。
  lastLine: string;
};

export function createUpstreamRunTracker(init: UpstreamRunTrackerInit): UpstreamRunTracker {
  const tier = priceTierForSize(init.size);
  const runs: UpstreamRun[] = [];
  let onFallback = false;
  let attempts = 0;
  let open: OpenRequest | null = null;
  let done = false;

  const close = (outcome: UpstreamRunOutcome, now: number, message?: string) => {
    if (!open) return;
    const target = onFallback && init.fallback ? init.fallback : init.primary;
    const run: UpstreamRun = {
      ...target,
      id: `${init.jobId}#${runs.length + 1}`,
      jobId: init.jobId,
      at: open.at,
      durationMs: Math.max(0, Math.round(now - open.at)),
      outcome,
      attempt: open.attempt,
      mode: init.mode,
      size: init.size,
      tier,
      quality: init.quality,
    };
    if (onFallback) run.fallback = true;
    if (open.firstFrameAt !== undefined) run.firstFrameMs = Math.max(0, Math.round(open.firstFrameAt - open.at));
    if (outcome === "failure") Object.assign(run, failureFields(message || open.lastLine));
    runs.push(run);
    open = null;
  };

  const finish = (): UpstreamRun[] => {
    done = true;
    return runs.slice();
  };

  return {
    onLog(line, now = Date.now()) {
      if (done) return;
      const text = String(line ?? "").trim();
      if (!text) return;
      if (REQUEST_LINE.test(text)) {
        // 上一个请求没等到重试那一行就结束了（尺寸被拒后换尺寸重发）。
        close("failure", now);
        attempts += 1;
        open = { at: now, attempt: attempts, lastLine: "" };
        return;
      }
      if (RETRY_LINE.test(text)) {
        close("failure", now);
        return;
      }
      if (FALLBACK_LINE.test(text)) {
        close("failure", now);
        onFallback = true;
        attempts = 0;
        return;
      }
      if (open) open.lastLine = text;
    },
    onPreview(now = Date.now()) {
      if (!done && open && open.firstFrameAt === undefined) open.firstFrameAt = now;
    },
    succeed(now = Date.now()) {
      if (done) return [];
      // 内核总会先写「第 N 次请求」；万一没写，也把这次出图记成一个请求。
      if (!open && runs.length === 0) open = { at: now, attempt: 1, lastLine: "" };
      close("success", now);
      return finish();
    },
    fail(message, now = Date.now()) {
      if (done) return [];
      const text = String(message ?? "");
      if (CANCELLED_RUN_MESSAGE.test(text)) close("cancelled", now);
      else if (LOCAL_FAILURE_AFTER_IMAGE.test(text)) close("success", now);
      else close("failure", now, text);
      return finish();
    },
  };
}
