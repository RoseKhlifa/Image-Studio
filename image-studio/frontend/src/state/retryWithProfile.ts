// 换渠道重试：出错以后用另一个渠道把上一次请求原样再发一次（同样的提示词、源图、参数）。
//
// 只这一次用那个渠道：当前选中的渠道不变，也不走备用上游——和多渠道对比给每个渠道发
// 请求是同一套做法（见 studioStore 里的对比分支）。结果照常进历史，记录上的渠道和模型
// 是实际用的那个。
//
// 指定的渠道存在这个模块里（一次性），submit 开头取走并清掉，所以下一次提交照常用当前渠道。

import { GetStoredAPIKey } from "../platform/runtime/host";
import { keyringUserFor } from "../lib/profiles";
import { normalizeConcurrencyLimit } from "./workspaceRuntime";
import type { StudioState } from "./studioStore.types";
import type { UpstreamProfile } from "../types/domain";

export type RetryProfileTarget = {
  profile: UpstreamProfile;
  apiKey: string;
};

let pending: RetryProfileTarget | null = null;

/** submit 开头调用：取走这一次指定的渠道，并清掉。 */
export function takeRetryProfileTarget(): RetryProfileTarget | null {
  const target = pending;
  pending = null;
  return target;
}

/** 只给测试用：清掉还没被取走的那一个。 */
export function clearRetryProfileTarget(): void {
  pending = null;
}

/** 能换过去的渠道：填了地址、不是当前这个。 */
export function retryProfileCandidates(
  profiles: readonly UpstreamProfile[],
  activeProfileId: string,
): UpstreamProfile[] {
  return profiles.filter((profile) => profile.id !== activeProfileId && profile.baseURL.trim());
}

/**
 * 这一次的请求字段换成指定渠道的：地址之外的 Key、模型、协议都跟着它，并且不要备用上游。
 * 地址和尺寸、质量由 submit 自己按这个渠道换算。
 */
export function retryRequestFields(target: RetryProfileTarget) {
  const { profile } = target;
  return {
    apiKey: target.apiKey,
    customHeaders: profile.customHeaders,
    textModelID: profile.textModelID,
    imageModelID: profile.imageModelID,
    reasoningEffort: profile.reasoningEffort,
    responsesTransport: profile.responsesTransport ?? "sse",
    requestPolicy: profile.requestPolicy,
    imagesNewAPICompat: profile.imagesNewAPICompat === true,
    allowInsecureConnection: profile.allowInsecureConnection === true,
    concurrencyLimit: normalizeConcurrencyLimit(profile.concurrencyLimit ?? 0),
    fallbackProfile: undefined,
  } as const;
}

type RetryHost = {
  getState: () => StudioState;
};

/**
 * 用指定的渠道把上一次请求再发一次。那个渠道没有 Key 就不发，提示去配置。
 * host 就是 useStudioStore：这个模块不 import store，省掉一圈循环引用。
 */
export async function retryWithProfile(host: RetryHost, profileId: string): Promise<void> {
  const state = host.getState();
  if (state.isRunning || !state.lastPayload) return;
  const profile = state.profiles.find((item) => item.id === profileId);
  if (!profile) {
    state.pushToast("这个渠道已经不在了，先在上游配置里看看。", "warn", 6000);
    return;
  }
  const name = profile.name.trim() || "未命名渠道";
  if (!profile.baseURL.trim()) {
    state.pushToast(`渠道「${name}」还没有填地址，先在上游配置里填好。`, "warn", 6000);
    state.openUpstreamConfig("app");
    return;
  }
  const apiKey = profile.id === state.activeProfileId
    ? state.apiKey.trim()
    : String(await GetStoredAPIKey(keyringUserFor(profile.id)).catch(() => "")).trim();
  if (!apiKey) {
    state.pushToast(`渠道「${name}」还没有填 API Key，先在上游配置里填好。`, "warn", 6000);
    state.openUpstreamConfig("app");
    return;
  }
  pending = { profile, apiKey };
  host.getState().clearError();
  await host.getState().submit();
}
