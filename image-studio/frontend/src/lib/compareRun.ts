// 对比出图：同一个提示词同时发给勾选的几个生图渠道，每个渠道出同样的张数。
// 画布上一列是一个渠道（每个渠道一张时按普通网格排），每格标出渠道和模型。
// 这里只放纯函数，提交流程、画布网格和输入框里的开关都用它。

import type { UpstreamProfile, UpstreamProvider } from "../types/domain";
import { runGridColumns } from "../state/runGridSlots.ts";

export const COMPARE_ENABLED_KEY = "gptcodex.compareEnabled";
export const COMPARE_PROFILE_IDS_KEY = "gptcodex.compareProfileIds";
// 最多四个渠道、每个渠道最多四张，再多画布上就看不清了。
export const COMPARE_MAX_PROFILES = 4;
export const COMPARE_MAX_PER_PROFILE = 4;

// 一个格子是哪个渠道出的。name 和 model 记的是提交时的样子。
export type CompareSlotLabel = {
  profileId: string;
  name: string;
  model: string;
};

// 一次对比出图的格子布局：参与的渠道数，和每个格子对应的渠道。
export type RunSlotCompare = {
  profiles: number;
  labels: Record<number, CompareSlotLabel>;
};

export function normalizeCompareProfileIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (!id || out.includes(id)) continue;
    out.push(id);
    if (out.length >= COMPARE_MAX_PROFILES) break;
  }
  return out;
}

// 勾选或取消一个渠道；已经满四个时再勾不生效。
export function toggleCompareProfileId(ids: readonly string[], id: string): string[] {
  if (ids.includes(id)) return ids.filter((item) => item !== id);
  if (ids.length >= COMPARE_MAX_PROFILES) return [...ids];
  return [...ids, id];
}

// 真正参与对比的渠道：按渠道列表里的顺序，跳过已经删掉的和没填地址的。
export function resolveCompareProfiles<T extends Pick<UpstreamProfile, "id" | "baseURL">>(
  profiles: readonly T[],
  ids: readonly string[],
): T[] {
  const wanted = new Set(ids);
  return profiles.filter((profile) => wanted.has(profile.id) && profile.baseURL.trim()).slice(0, COMPARE_MAX_PROFILES);
}

// 「张数」在对比出图里是每个渠道出几张。
export function comparePerProfile(batchCount: number): number {
  const n = Math.floor(Number(batchCount));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(COMPARE_MAX_PER_PROFILE, n);
}

// 格子按「一行一轮、一列一个渠道」排。
export function compareSlotIndex(profileIndex: number, round: number, profileCount: number): number {
  return round * profileCount + profileIndex;
}

export function buildRunSlotCompare(targets: readonly CompareSlotLabel[], perProfile: number): RunSlotCompare {
  const labels: Record<number, CompareSlotLabel> = {};
  for (let round = 0; round < perProfile; round++) {
    targets.forEach((target, index) => {
      labels[compareSlotIndex(index, round, targets.length)] = { ...target };
    });
  }
  return { profiles: targets.length, labels };
}

// 每个渠道不止一张时一列一个渠道；一张时按普通网格排（两个并排、四个 2×2）。
export function compareGridColumns(profileCount: number, slotCount: number): number {
  if (profileCount >= 2 && slotCount > profileCount) return profileCount;
  return runGridColumns(slotCount);
}

function providerName(provider: UpstreamProvider | undefined): string {
  if (provider === "google") return "Google Gemini";
  if (provider === "grok") return "Grok";
  return "";
}

export type CompareCheckTarget = {
  profile: Pick<UpstreamProfile, "name" | "provider">;
  apiKey: string;
};

// 提交前拦下来的原因；能发就返回 null。
export function compareBlockReason(input: {
  targets: readonly CompareCheckTarget[];
  loopEnabled: boolean;
  batchProcessEnabled: boolean;
  hasMask: boolean;
}): string | null {
  if (input.batchProcessEnabled) return "对比出图不能和批量处理同时用，先关掉其中一个。";
  if (input.loopEnabled) return "对比出图不能和循环出图同时用，先关掉其中一个。";
  if (input.targets.length < 2) return "对比出图至少要勾选两个填好地址的生图渠道。";
  const missingKey = input.targets.find((target) => !target.apiKey.trim());
  if (missingKey) return `生图渠道「${missingKey.profile.name}」还没有填 API Key，先在上游配置里填好，或者在对比里取消勾选它。`;
  if (input.hasMask) {
    const noMask = input.targets.find((target) => providerName(target.profile.provider));
    if (noMask) {
      return `「${noMask.profile.name}」是 ${providerName(noMask.profile.provider)} 渠道，不支持蒙版。在对比里取消勾选它，或者清空蒙版再提交。`;
    }
  }
  return null;
}
