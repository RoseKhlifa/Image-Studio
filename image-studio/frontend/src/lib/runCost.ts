// 这次出图大概要花多少钱，以及今天已经花了多少。
//
// 钱的来源只有「上游单价」那张表（upstreamPricing）：每个渠道按尺寸档位（1K / 2K / 4K）
// 填一张图多少钱。所以这里算的全是估算：张数 × 单价，失败的请求不算钱。
//
// 一张表只有一种货币，估价和「今天已花」都从同一张表来，所以两种货币永远不会加在一起；
// 上限也按这张表的货币理解，换币种不换算金额。
//
// 没填单价就返回 null：估不准不如不说，界面上什么都不显示，也不拦。

import { normalizeResolutionSelection, normalizeSizeSelection } from "../components/panel/sizeCapabilities.ts";
import {
  currencySymbol,
  formatMoney,
  priceOf,
  type PriceCurrency,
  type SpendLimits,
  type UpstreamPricing,
} from "./upstreamPricing.ts";
import { priceTierForSize, upstreamKey, type UpstreamPriceTier, type UpstreamRun } from "./upstreamRuns.ts";
import type {
  APIMode,
  AutoAspectResolutionPreset,
  CustomAspectRatio,
  Mode,
  RequestPolicy,
  SizeValue,
  UpstreamProfile,
} from "../types/domain";

// 一个渠道的出图能力，决定它实际会请求多大的图。
export type RunCostCapability = {
  apiMode: APIMode;
  requestPolicy: RequestPolicy;
  imageModelID?: string;
};

// 输入框里当前的尺寸选择。
export type RunCostSizing = {
  mode: Mode;
  size: SizeValue;
  editAutoAspectResolution: AutoAspectResolutionPreset;
  customAspectRatios: CustomAspectRatio[];
};

export type RunCostTarget = {
  profileId: string;
  capability: RunCostCapability;
  images: number;
};

export type RunCostEstimate = {
  amount: number;
  currency: PriceCurrency;
  // 这次一共几张，含所有渠道。
  images: number;
};

// 单价按这个渠道实际会请求的尺寸档位查：提交时每个渠道按自己的能力换算尺寸，
// 设置里选的尺寸它不一定支持。图生图跟随参考图比例时，档位就是选的那个分辨率。
export function priceTierForRun(capability: RunCostCapability, sizing: RunCostSizing): UpstreamPriceTier {
  if (sizing.mode === "edit" && sizing.editAutoAspectResolution !== "") {
    return priceTierForSize(normalizeResolutionSelection(sizing.editAutoAspectResolution || "1k", capability));
  }
  return priceTierForSize(normalizeSizeSelection(sizing.size, capability, sizing.customAspectRatios));
}

function roundMoney(amount: number): number {
  return Math.round(amount * 1e6) / 1e6;
}

function normalizeImages(value: number): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * 这次预计花多少。任一渠道在它这次的尺寸档位上没填单价就返回 null——
 * 少算一个渠道的钱比报一个偏低的数字更误导人。
 */
export function estimateRunCost(
  pricing: UpstreamPricing,
  targets: readonly RunCostTarget[],
  sizing: RunCostSizing,
): RunCostEstimate | null {
  let amount = 0;
  let images = 0;
  let counted = 0;
  for (const target of targets) {
    const count = normalizeImages(target.images);
    if (count === 0) continue;
    const price = target.profileId
      ? priceOf(pricing, `profile:${target.profileId}`, priceTierForRun(target.capability, sizing))
      : undefined;
    if (price === undefined) return null;
    amount += price * count;
    images += count;
    counted += 1;
  }
  if (counted === 0) return null;
  return { amount: roundMoney(amount), currency: pricing.currency, images };
}

/** 生成按钮旁边那行字：「3 张 · 约 ¥0.60」。 */
export function formatRunCostLabel(estimate: RunCostEstimate): string {
  return `${estimate.images} 张 · 约 ${formatMoney(estimate.amount, estimate.currency)}`;
}

/** 这次要发请求的渠道和各自的张数。对比出图是每个勾选的渠道各出 perProfile 张。 */
export function runCostTargets(input: {
  profiles: readonly UpstreamProfile[];
  activeProfileId: string;
  // 对比出图勾选的渠道（已经按渠道列表清洗过）和每个渠道的张数。
  compareProfiles?: readonly UpstreamProfile[];
  comparePerProfile?: number;
  // 普通出图这次一共几张（循环出图是循环张数，批量目录是图片数 × 每张张数）。
  images: number;
  // 换渠道重试：这一次实际用的渠道。
  profileOverride?: UpstreamProfile | null;
}): RunCostTarget[] {
  const capabilityOf = (profile: UpstreamProfile): RunCostCapability => ({
    apiMode: profile.apiMode,
    requestPolicy: profile.requestPolicy,
    imageModelID: profile.imageModelID,
  });
  if (input.compareProfiles && input.compareProfiles.length > 0) {
    const per = normalizeImages(input.comparePerProfile ?? 1);
    return input.compareProfiles.map((profile) => ({
      profileId: profile.id,
      capability: capabilityOf(profile),
      images: per,
    }));
  }
  const profile = input.profileOverride
    ?? input.profiles.find((item) => item.id === input.activeProfileId)
    ?? null;
  if (!profile) return [];
  return [{ profileId: profile.id, capability: capabilityOf(profile), images: input.images }];
}

/** 本地时间今天零点的时间戳。 */
export function startOfDay(now: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}


/**
 * since 之后成功出图的请求一共花了多少：成功的请求按当时那个渠道、那个档位的单价算，
 * 失败和取消不算钱。渠道没填单价（或单价后来被删了）的那部分算不出来，不计入。
 */
export function spentSince(runs: readonly UpstreamRun[], pricing: UpstreamPricing, since: number): number {
  let amount = 0;
  for (const run of runs) {
    if (run.outcome !== "success" || run.at < since) continue;
    const price = priceOf(pricing, upstreamKey(run), run.tier);
    if (price !== undefined) amount += price;
  }
  return roundMoney(amount);
}

export type SpendLimitHit = {
  kind: "perRun" | "daily";
  title: string;
  message: string;
  confirmLabel: string;
};

/**
 * 这次该不该先问一句。先看单次上限，再看当天累计；都没超（或没设上限）就返回 null。
 * spentToday 和 estimate 都来自同一张单价表，所以是同一种货币。
 */
export function checkSpendLimits(input: {
  estimate: RunCostEstimate;
  limits: SpendLimits;
  spentToday: number;
}): SpendLimitHit | null {
  const { estimate, limits } = input;
  const money = (amount: number) => formatMoney(amount, estimate.currency);
  if (limits.perRun !== undefined && estimate.amount > limits.perRun) {
    return {
      kind: "perRun",
      title: "这次花费超过上限",
      message: `这次预计约 ${money(estimate.amount)}，超过你设的单次上限 ${money(limits.perRun)}。继续？`,
      confirmLabel: "继续出图",
    };
  }
  const spentToday = Number.isFinite(input.spentToday) ? Math.max(0, input.spentToday) : 0;
  if (limits.daily !== undefined && roundMoney(spentToday + estimate.amount) > limits.daily) {
    return {
      kind: "daily",
      title: "今天花费超过上限",
      message: `今天已花约 ${money(spentToday)}，这次预计约 ${money(estimate.amount)}，`
        + `加起来超过你设的当天上限 ${money(limits.daily)}。继续？`,
      confirmLabel: "继续出图",
    };
  }
  return null;
}

/** 上限输入框旁边的货币符号，和单价用的是同一个。 */
export function limitCurrencySymbol(pricing: UpstreamPricing): string {
  return currencySymbol(pricing.currency);
}
