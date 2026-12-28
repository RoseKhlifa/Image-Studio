import type { APIMode, ReasoningEffortValue, RequestPolicy, ResponsesTransport, UpstreamProfile, UpstreamProvider } from "../types/domain";
import { DEFAULT_TEXT_MODEL } from "../../../../shared/kernel/requestModel.js";

function normalizeReasoningEffort(value: unknown): ReasoningEffortValue {
  return value === "low" || value === "medium" || value === "high" || value === "xhigh"
    ? value
    : "xhigh";
}

export function normalizeResponsesTransport(value: unknown): ResponsesTransport {
  return value === "websocket" ? "websocket" : "sse";
}

export function normalizeUpstreamProvider(value: unknown): UpstreamProvider {
  if (value === "google" || value === "grok") return value;
  return "openai";
}

export function upstreamProviderLabel(provider: UpstreamProvider): string {
  if (provider === "google") return "Google Gemini";
  if (provider === "grok") return "Grok / xAI";
  return "OpenAI / 兼容中转";
}

// localStorage 键名规范:
//   gptcodex.profiles        —— UpstreamProfile[] JSON(无 apiKey,key 在 keyring)
//   gptcodex.activeProfileId —— 当前 active profile 的 id
//   gptcodex.aiProfileId     —— AI 优化 / 图片反推单独指定的 profile;空 = 跟随生图渠道
//
// 老格式(v0.1.5 及之前)在 bootstrap 一次性迁移:
//   gptcodex.apiMode                            "responses" | "images"
//   gptcodex.{responses,images}.baseURL
//   gptcodex.{responses,images}.textModelID
//   gptcodex.{responses,images}.imageModelID
//   gptcodex.{responses,images}.concurrencyLimit
//   keyring api-key:responses / api-key:images  → 搬到 api-key:profile:<newId>
export const PROFILES_LS_KEY = "gptcodex.profiles";
export const ACTIVE_PROFILE_LS_KEY = "gptcodex.activeProfileId";
export const AI_PROFILE_LS_KEY = "gptcodex.aiProfileId";

// crypto.randomUUID 在 WebView2 / 现代 Chromium 都有。fallback 防御老内核。
export function genProfileId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch { /* ignore */ }
  return "p-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

// keyringUser 把前端的 profile id 翻成后端 credentials.go 用的 user 字段。
// 命名空间 "profile:" 是为了和老的 "api-key:responses" / "api-key:images" 区分。
export function keyringUserFor(profileId: string): string {
  return `profile:${profileId}`;
}

export function apiModeLabel(mode: APIMode): string {
  return mode === "images" ? "Images API" : "Responses API";
}

export function requestPolicyLabel(mode: RequestPolicy): string {
  return mode === "compat" ? "兼容中转扩展" : "OpenAI 标准";
}

// 从可信任的 JSON 反序列化一个 profile。字段缺失 / 类型不对回 null,bootstrap
// 里遇到坏的就跳过,不让一条坏数据带崩整张表。
export function tryParseProfile(raw: unknown): UpstreamProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" ? o.id : "";
  const name = typeof o.name === "string" ? o.name : "";
  const provider = normalizeUpstreamProvider(o.provider);
  const apiMode = provider !== "openai" || o.apiMode === "images" ? "images" : "responses";
  const responsesTransport = normalizeResponsesTransport(o.responsesTransport);
  const requestPolicy = o.requestPolicy === "compat" ? "compat" : "openai";
  const imagesNewAPICompat = o.imagesNewAPICompat === true;
  const allowInsecureConnection = o.allowInsecureConnection === true;
  const baseURL = typeof o.baseURL === "string" ? o.baseURL : "";
  const textModelID = typeof o.textModelID === "string" ? o.textModelID : "";
  const imageModelID = typeof o.imageModelID === "string" ? o.imageModelID : "";
  const reasoningEffort = normalizeReasoningEffort(o.reasoningEffort);
  const concurrencyLimit = typeof o.concurrencyLimit === "number" && o.concurrencyLimit >= 0
    ? Math.floor(o.concurrencyLimit) : 0;
  const fallbackProfileId = typeof o.fallbackProfileId === "string" ? o.fallbackProfileId.trim() : "";
  const createdAt = typeof o.createdAt === "number" ? o.createdAt : Date.now();
  const lastUsedAt = typeof o.lastUsedAt === "number" ? o.lastUsedAt : undefined;
  if (!id || !name) return null;
  return {
    id,
    name,
    provider,
    apiMode,
    responsesTransport,
    requestPolicy,
    imagesNewAPICompat,
    allowInsecureConnection,
    ...(Number(o.customHeaderCount) > 0 ? { customHeaderCount: Number(o.customHeaderCount) } : {}),
    baseURL,
    textModelID,
    imageModelID,
    reasoningEffort,
    concurrencyLimit,
    fallbackProfileId: fallbackProfileId || undefined,
    createdAt,
    lastUsedAt,
  };
}

// 列表里挑当前 active —— activeProfileId 命中时用它,否则用最近使用过的,
// 否则就第一条。空列表返回 null,调用方据此弹「首次配置」modal。
export function pickActiveProfile(
  profiles: UpstreamProfile[],
  activeId: string,
): UpstreamProfile | null {
  if (profiles.length === 0) return null;
  const byId = profiles.find((p) => p.id === activeId);
  if (byId) return byId;
  const sorted = [...profiles].sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0));
  return sorted[0] ?? profiles[0];
}

// AI 渠道(提示词优化、图片反推)固定走 OpenAI 兼容的 /v1/responses,用 profile
// 的 textModelID(留空 = gpt-6-sol)。它跟 profile 的 apiMode 无关:apiMode 只
// 决定生图走哪个接口,Images API 的中转一样可以兼任 AI 渠道。Google / Grok
// 官方接口没有 /v1/responses,所以不能当 AI 渠道。
export { DEFAULT_TEXT_MODEL };

// AI 优化和反推实际用的文字模型。
export function aiTextModelOf(profile: Pick<UpstreamProfile, "textModelID">): string {
  return profile.textModelID.trim() || DEFAULT_TEXT_MODEL;
}

export function canServeAI(profile: Pick<UpstreamProfile, "provider"> | null | undefined): boolean {
  return !!profile && (profile.provider ?? "openai") === "openai";
}

// aiProfileId 为空表示「跟随生图渠道」。单独指定的那条被删掉或换成了
// Google / Grok,就回到跟随,不会悄悄换成列表里的另一条。
export function normalizeAIProfileId(profiles: UpstreamProfile[], aiProfileId: string): string {
  const explicit = profiles.find((profile) => profile.id === aiProfileId);
  return explicit && canServeAI(explicit) ? explicit.id : "";
}

// 当前实际负责 AI 的 profile:单独指定的那条,否则是生图渠道本身。生图渠道
// 不能兼任(Google / Grok)时返回 null,界面据此提示去指定一条。
export function pickAIProfile(
  profiles: UpstreamProfile[],
  aiProfileId: string,
  activeProfileId = "",
): UpstreamProfile | null {
  const explicitId = normalizeAIProfileId(profiles, aiProfileId);
  if (explicitId) return profiles.find((profile) => profile.id === explicitId) ?? null;
  const active = profiles.find((profile) => profile.id === activeProfileId);
  return active && canServeAI(active) ? active : null;
}

// AI 渠道的界面状态:跟随还是单独指定,以及跟随时为什么不可用。
export type AIChannelState =
  | { kind: "explicit"; profile: UpstreamProfile }
  | { kind: "follow"; profile: UpstreamProfile }
  | { kind: "follow-unavailable"; active: UpstreamProfile | null };

export function describeAIChannel(
  profiles: UpstreamProfile[],
  aiProfileId: string,
  activeProfileId: string,
): AIChannelState {
  const explicitId = normalizeAIProfileId(profiles, aiProfileId);
  const explicit = explicitId ? profiles.find((profile) => profile.id === explicitId) : undefined;
  if (explicit) return { kind: "explicit", profile: explicit };
  const active = profiles.find((profile) => profile.id === activeProfileId) ?? null;
  if (active && canServeAI(active)) return { kind: "follow", profile: active };
  return { kind: "follow-unavailable", active };
}

// AI 渠道不可用时给用户看的一句话(toast 和按钮提示共用)。
export function aiChannelUnavailableReason(state: AIChannelState): string {
  if (state.kind !== "follow-unavailable") return "";
  if (!state.active) return "还没有上游配置";
  return `生图渠道「${state.active.name}」是 ${upstreamProviderLabel(state.active.provider ?? "openai")}，不能做 AI 优化和反推，请单独指定一个 OpenAI 兼容渠道`;
}

export function persistAIProfileId(id: string): void {
  try {
    if (id) localStorage.setItem(AI_PROFILE_LS_KEY, id);
    else localStorage.removeItem(AI_PROFILE_LS_KEY);
  } catch {}
}

export function loadStoredAIProfileId(): string {
  try { return localStorage.getItem(AI_PROFILE_LS_KEY) ?? ""; } catch { return ""; }
}

export function nextDefaultProfileName(profiles: UpstreamProfile[] = []): string {
  const usedNumbers = new Set<number>();
  for (const profile of profiles) {
    const match = profile.name.trim().match(/^配置\s*(\d+)$/);
    if (!match) continue;
    const value = Number(match[1]);
    if (Number.isInteger(value) && value > 0) usedNumbers.add(value);
  }
  let index = 1;
  while (usedNumbers.has(index)) index += 1;
  return `配置${index}`;
}

// 新建 profile 的默认值。生图默认走 Images API:兼容面最广,中转基本都支持;
// AI 优化 / 反推不看这个字段,始终走 Responses。
export function makeBlankProfile(apiMode: APIMode = "images", profiles: UpstreamProfile[] = []): UpstreamProfile {
  return {
    id: genProfileId(),
    name: nextDefaultProfileName(profiles),
    provider: "openai",
    apiMode,
    responsesTransport: "sse",
    requestPolicy: "openai",
    imagesNewAPICompat: false,
    allowInsecureConnection: false,
    baseURL: "",
    textModelID: "",
    imageModelID: "",
    reasoningEffort: "xhigh",
    concurrencyLimit: 0,
    fallbackProfileId: undefined,
    createdAt: Date.now(),
  };
}

// 复制一个 profile,name 末尾追加「副本」并生成新 id。
// keyring 里的 apiKey 由调用方在 commit 后单独搬过来(get → set)。
export function duplicateProfile(p: UpstreamProfile): UpstreamProfile {
  return {
    ...p,
    id: genProfileId(),
    name: `${p.name} · 副本`,
    createdAt: Date.now(),
    lastUsedAt: undefined,
  };
}
