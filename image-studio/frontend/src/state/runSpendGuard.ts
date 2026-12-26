// 出图前的花费检查：这次预计超过单次上限，或者今天已花加上这次超过当天上限，就先问一句。
// 由 submitInput 里的 confirmPlannedRun 调用，所以快捷键、重新生成、换渠道重试都会经过；
// 生成队列在加入队列时就问过了，轮到它时不再问。
//
// 张数由调用方传入：提示词变量会把一次提交变成「组合数 × 每种张数」张。
// 没设单价、或者没设上限时什么都不问。

import {
  checkSpendLimits,
  estimateRunCost,
  runCostTargets,
  spentSince,
  startOfDay,
  type RunCostEstimate,
  type RunCostSizing,
  type SpendLimitHit,
} from "../lib/runCost.ts";
import { comparePerProfile, resolveCompareProfiles } from "../lib/compareRun.ts";
import { hasSpendLimit, loadUpstreamPricing, type UpstreamPricing } from "../lib/upstreamPricing.ts";
import { loadUpstreamRuns } from "../lib/upstreamRunStore.ts";
import { batchProcessEnabledFor } from "./workspaceRuntime";
import type { StudioState } from "./studioStore.types";
import type { UpstreamProfile } from "../types/domain";

// 估价要用到的那几项状态。
export type RunSpendState = Pick<
  StudioState,
  "profiles" | "activeProfileId" | "compareEnabled" | "compareProfileIds" | "batchCount"
  | "mode" | "editSourceMode" | "batchProcess" | "size" | "editAutoAspectResolution" | "customAspectRatios"
>;

function sizingOf(state: RunSpendState): RunCostSizing {
  return {
    mode: state.mode,
    size: state.size,
    editAutoAspectResolution: batchProcessEnabledFor(state) ? state.batchProcess.autoAspectResolution : state.editAutoAspectResolution,
    customAspectRatios: state.customAspectRatios,
  };
}

function compareProfilesOf(state: RunSpendState, profileOverride: UpstreamProfile | null): UpstreamProfile[] | undefined {
  // 换渠道重试只发给指定的那个渠道，这一次不走对比。
  if (profileOverride || !state.compareEnabled) return undefined;
  const picked = resolveCompareProfiles(state.profiles, state.compareProfileIds);
  return picked.length >= 2 ? picked : undefined;
}

/**
 * 这次预计花多少。没单价（或这次一张都不出）时返回 null，界面上就什么都不显示。
 * images 是普通出图这次一共几张；对比出图按每个渠道各自的张数算，不看 images。
 */
export function estimateCurrentRunCost(
  state: RunSpendState,
  input: { images: number; profileOverride?: UpstreamProfile | null; pricing?: UpstreamPricing },
): RunCostEstimate | null {
  const pricing = input.pricing ?? loadUpstreamPricing();
  const profileOverride = input.profileOverride ?? null;
  const targets = runCostTargets({
    profiles: state.profiles,
    activeProfileId: state.activeProfileId,
    compareProfiles: compareProfilesOf(state, profileOverride),
    comparePerProfile: comparePerProfile(state.batchCount),
    images: input.images,
    profileOverride,
  });
  return estimateRunCost(pricing, targets, sizingOf(state));
}

/** 今天（本地时间零点起）成功出图一共花了多少。读不到记录时当成 0。 */
export async function spentToday(pricing: UpstreamPricing, now = Date.now()): Promise<number> {
  const since = startOfDay(now);
  const runs = await loadUpstreamRuns(since).catch(() => []);
  return spentSince(runs, pricing, since);
}

/**
 * 这次会不会超过花费上限：超了返回要问用户的那句话；没超、没设上限、或者估不出价
 * （没填单价）时返回 null。确认框由调用方弹（和提示词变量的确认并成一个）。
 */
export async function runSpendHit(
  state: RunSpendState,
  input: {
    images: number;
    profileOverride?: UpstreamProfile | null;
    now?: number;
  },
): Promise<SpendLimitHit | null> {
  const pricing = loadUpstreamPricing();
  if (!hasSpendLimit(pricing.limits)) return null;
  const estimate = estimateCurrentRunCost(state, { images: input.images, profileOverride: input.profileOverride, pricing });
  if (!estimate) return null;
  return checkSpendLimits({
    estimate,
    limits: pricing.limits,
    spentToday: pricing.limits.daily === undefined ? 0 : await spentToday(pricing, input.now ?? Date.now()),
  });
}
