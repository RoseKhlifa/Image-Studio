import { normalizeGIFFrameCount, normalizeGIFFrameDurationMs } from "../../../../shared/kernel/requestModel.js";
import { LoadCompatibilityState, SaveCompatibilityState } from "../platform/runtime/host.ts";
import { targetPlatform } from "../platform/index.ts";
import type {
  AutoAspectResolutionPreset,
  BatchProcessConfig,
  BackgroundValue,
  CompletionNotificationConfig,
  CustomAspectRatio,
  EditSourceMode,
  CompletionSoundConfig,
  HistoryItem,
  ImageStyleValue,
  InputFidelityValue,
  KernelRuntimeMode,
  ModerationValue,
  OutputFormatValue,
  Preset,
  PromptTemplate,
  ProxyMode,
  ThemeMode,
  UpstreamProfile,
} from "../types/domain.ts";
import { ACTIVE_PROFILE_LS_KEY, AI_PROFILE_LS_KEY, PROFILES_LS_KEY, tryParseProfile } from "./profiles.ts";
import { normalizeProxyMode, persistProxyConfig } from "./proxy.ts";
import {
  normalizeCustomAspectRatios,
  persistCustomAspectRatios,
} from "./customAspectRatios.ts";
import {
  historyLibraryIsComplete,
  historyWritesSettled,
  loadTrustedOutputRoots,
  loadAllHistory,
  persistImportedHistory,
} from "./storage.ts";
import { mergeHistoryItems } from "./history.ts";
import {
  normalizeCompletionSoundConfig,
  persistCompletionSoundConfig,
} from "./completionSound.ts";
import {
  normalizeCompletionNotificationConfig,
  persistCompletionNotificationConfig,
} from "./completionNotification.ts";
import { normalizePromptTemplates } from "./promptTemplates.ts";
import { normalizeAutoRetryCount } from "../../../../shared/kernel/requestModel.js";

const SCHEMA_VERSION = 1;
const MARKER_KEY = "gptcodex.compatStateUpdatedAt";
const AUTO_CHECK_APP_UPDATES_KEY = "gptcodex.autoCheckAppUpdates";

type AdvancedFloatingPanelPrefs = {
  x?: number;
  y?: number;
  groups?: Record<string, boolean>;
};

export type CompatibilityState = {
  schemaVersion: number;
  client?: string;
  updatedAt: number;
  settings: {
    proxyMode?: ProxyMode;
    proxyURL?: string;
    theme?: ThemeMode;
    fontScale?: number;
    outputFormat?: OutputFormatValue;
    frameCount?: number;
    frameDurationMs?: number;
    background?: BackgroundValue;
    outputCompression?: number;
    inputFidelity?: InputFidelityValue;
    imageStyle?: ImageStyleValue;
    moderation?: ModerationValue;
    userIdentifier?: string;
    partialImages?: number;
    protectStreamPreview?: boolean;
    autoRetryEnabled?: boolean;
    autoRetryCount?: number;
    promptTemplates?: PromptTemplate[];
    outputDir?: string;
    promptHistory?: string[];
    presets?: Preset[];
    customAspectRatios?: CustomAspectRatio[];
    kernelRuntimeMode?: KernelRuntimeMode;
    trustedOutputRoots?: string[];
    savePromptSuppressed?: boolean;
    keepLogs?: boolean;
    cleanupPreviewCacheOnExit?: boolean;
    ignoredReleaseTag?: string;
    autoCheckAppUpdates?: boolean;
    completionSound?: CompletionSoundConfig;
    completionNotification?: CompletionNotificationConfig;
    advancedFloatingPanel?: AdvancedFloatingPanelPrefs;
  };
  profiles: UpstreamProfile[];
  activeProfileId: string;
  aiProfileId?: string;
  history: HistoryItem[];
  historyFull?: Array<{ id: string; imageB64: string }>;
};

export type CompatibilityExportInput = {
  history: HistoryItem[];
  profiles: UpstreamProfile[];
  activeProfileId: string;
  aiProfileId: string;
  proxyMode: ProxyMode;
  proxyURL: string;
  theme: ThemeMode;
  fontScale: number;
  outputFormat: OutputFormatValue;
  frameCount?: number;
  frameDurationMs?: number;
  background: BackgroundValue;
  outputCompression: number;
  inputFidelity: InputFidelityValue;
  imageStyle: ImageStyleValue;
  moderation: ModerationValue;
  userIdentifier: string;
  partialImages: number;
  protectStreamPreview: boolean;
  autoRetryEnabled: boolean;
  autoRetryCount: number;
  promptTemplates: PromptTemplate[];
  promptHistory: string[];
  presets: Preset[];
  customAspectRatios: CustomAspectRatio[];
  kernelRuntimeMode: KernelRuntimeMode;
  keepLogs: boolean;
  cleanupPreviewCacheOnExit: boolean;
  ignoredReleaseTag: string;
  autoCheckAppUpdates: boolean;
  completionSound: CompletionSoundConfig;
  completionNotification: CompletionNotificationConfig;
};

let exportTimer: ReturnType<typeof setTimeout> | null = null;
let pendingExportInput: CompatibilityExportInput | null = null;
let exportInFlight = false;

const exportFields: Record<keyof CompatibilityExportInput, true> = {
  history: true, profiles: true, activeProfileId: true, aiProfileId: true,
  proxyMode: true, proxyURL: true, theme: true, fontScale: true, outputFormat: true, frameCount: true, frameDurationMs: true,
  background: true, outputCompression: true, inputFidelity: true, imageStyle: true,
  moderation: true, userIdentifier: true, partialImages: true, protectStreamPreview: true,
  autoRetryEnabled: true, autoRetryCount: true, promptTemplates: true, promptHistory: true,
  presets: true, customAspectRatios: true, kernelRuntimeMode: true, keepLogs: true,
  cleanupPreviewCacheOnExit: true, ignoredReleaseTag: true, autoCheckAppUpdates: true,
  completionSound: true, completionNotification: true,
};
const exportKeys = Object.keys(exportFields) as Array<keyof CompatibilityExportInput>;

export function createCompatibilityExportChangeDetector(): (input: CompatibilityExportInput) => boolean {
  let previousValues: unknown[] | null = null;
  let previousPreferences = "";
  let previousFingerprint = "";
  return (input) => {
    const values = exportKeys.map((key) => input[key]);
    const preferences = JSON.stringify([
      readLocalStorageString(advancedFloatingPanelStorageKey()),
      readLocalStorageString("gptcodex.outputDir"),
      readLocalStorageString("gptcodex.trustedOutputRoots"),
      readLocalStorageString("gptcodex.savePromptSuppressed"),
    ]);
    if (previousValues && preferences === previousPreferences
        && values.every((value, index) => Object.is(value, previousValues![index]))) return false;

    const fingerprint = compatibilityExportFingerprint(input);
    previousValues = values;
    previousPreferences = preferences;
    if (fingerprint === previousFingerprint) return false;
    previousFingerprint = fingerprint;
    return true;
  };
}

export async function importCompatibilityStateIfNewer(): Promise<boolean> {
  const state = normalizeCompatibilityState(await LoadCompatibilityState());
  if (!state || state.updatedAt <= 0) return false;
  if (state.updatedAt <= readLocalMarker()) return false;

  applyCompatibilityLocalStorage(state);
  await persistCompatibilityHistory(state);
  writeLocalMarker(state.updatedAt);
  return true;
}

export function scheduleCompatibilityExport(input: CompatibilityExportInput): void {
  if (exportTimer) clearTimeout(exportTimer);
  // Store actions replace arrays/objects. Keep only their immutable references
  // until the debounce fires; superseded events must not clone the full archive.
  pendingExportInput = Object.fromEntries(exportKeys.map((key) => [key, input[key]])) as CompatibilityExportInput;
  exportTimer = setTimeout(() => {
    exportTimer = null;
    void flushCompatibilityExport();
  }, 250);
}

async function flushCompatibilityExport(): Promise<void> {
  if (exportInFlight || !pendingExportInput) return;
  const snapshot = pendingExportInput;
  pendingExportInput = null;
  exportInFlight = true;
  try {
    await exportCompatibilityStateNow(cloneExportInput(snapshot));
  } catch (error) {
    if (typeof console !== "undefined") console.warn("compat export failed", error);
  } finally {
    exportInFlight = false;
    if (pendingExportInput && !exportTimer) void flushCompatibilityExport();
  }
}

export async function exportCompatibilityStateNow(input: CompatibilityExportInput): Promise<void> {
  // 本地数据库接管历史以后，宿主从数据库填写兼容文件里的历史，这里不再整份发过去；
  // 先等手头的历史写入落盘，刚出的图才不会漏掉。
  await historyWritesSettled();
  const history = await historyLibraryIsComplete()
    ? []
    : mergeHistoryItems([...input.history, ...await loadAllHistory()]);
  const state = buildCompatibilityState({ ...input, history });
  await SaveCompatibilityState(state as unknown as Record<string, unknown>);
  writeLocalMarker(state.updatedAt);
}

export function compatibilityExportFingerprint(input: CompatibilityExportInput): string {
  return JSON.stringify({
    profiles: input.profiles,
    activeProfileId: input.activeProfileId,
    aiProfileId: input.aiProfileId,
    proxyMode: input.proxyMode,
    proxyURL: input.proxyURL,
    theme: input.theme,
    fontScale: input.fontScale,
    outputFormat: input.outputFormat,
    frameCount: normalizeGIFFrameCount(input.frameCount),
    frameDurationMs: normalizeGIFFrameDurationMs(input.frameDurationMs),
    background: input.background,
    outputCompression: input.outputCompression,
    inputFidelity: input.inputFidelity,
    imageStyle: input.imageStyle,
    moderation: input.moderation,
    userIdentifier: input.userIdentifier,
    partialImages: input.partialImages,
    protectStreamPreview: input.protectStreamPreview,
    autoRetryEnabled: input.autoRetryEnabled,
    autoRetryCount: input.autoRetryCount,
    promptTemplates: input.promptTemplates,
    promptHistory: input.promptHistory,
    presets: input.presets,
    customAspectRatios: input.customAspectRatios,
    kernelRuntimeMode: input.kernelRuntimeMode,
    keepLogs: input.keepLogs,
    cleanupPreviewCacheOnExit: input.cleanupPreviewCacheOnExit,
    ignoredReleaseTag: input.ignoredReleaseTag,
    autoCheckAppUpdates: input.autoCheckAppUpdates,
    completionSound: input.completionSound,
    completionNotification: input.completionNotification,
    advancedFloatingPanel: readAdvancedFloatingPanelPrefs(),
    outputDir: readLocalStorageString("gptcodex.outputDir"),
    trustedOutputRoots: loadTrustedOutputRoots(),
    savePromptSuppressed: readLocalStorageString("gptcodex.savePromptSuppressed") === "1",
    history: input.history.map(historyFingerprint),
  });
}

// 配置备份只带设置和上游配置：不含历史记录和最近使用的提示词，也不含 API Key（它们不在快照里）。
export type ConfigSnapshot = Omit<CompatibilityState, "history" | "historyFull">;

export function buildConfigSnapshot(input: CompatibilityExportInput): ConfigSnapshot {
  const state = buildCompatibilityState({ ...input, history: [] });
  const settings = { ...state.settings };
  delete settings.promptHistory;
  return {
    schemaVersion: state.schemaVersion,
    client: "config-backup",
    updatedAt: state.updatedAt,
    settings,
    profiles: state.profiles,
    activeProfileId: state.activeProfileId,
    aiProfileId: state.aiProfileId,
  };
}

// 用快照覆盖本机的设置和上游配置；历史记录和最近使用的提示词保持不变。无法识别时返回 null。
export function applyConfigSnapshot(raw: unknown): ConfigSnapshot | null {
  const state = normalizeCompatibilityState(raw);
  if (!state) return null;
  state.settings.promptHistory = readStoredPromptHistory();
  applyCompatibilityLocalStorage(state);
  return {
    schemaVersion: state.schemaVersion,
    client: state.client,
    updatedAt: state.updatedAt,
    settings: state.settings,
    profiles: state.profiles,
    activeProfileId: state.activeProfileId,
    aiProfileId: state.aiProfileId,
  };
}

// 只在设置或上游配置变化时才变；历史和最近使用的提示词不影响它。
export function configSnapshotFingerprint(input: CompatibilityExportInput): string {
  return compatibilityExportFingerprint({ ...input, history: [], promptHistory: [] });
}

const configSnapshotKeys = exportKeys.filter((key) => key !== "history" && key !== "promptHistory");

// store 更新时会替换整个数组或对象，先比较引用，免得每次变化都计算指纹。
export function configSnapshotInputChanged(next: CompatibilityExportInput, previous: CompatibilityExportInput): boolean {
  return configSnapshotKeys.some((key) => !Object.is(next[key], previous[key]));
}

function readStoredPromptHistory(): string[] {
  try {
    return cleanStringList(JSON.parse(readLocalStorageString("gptcodex.promptHistory") || "[]"), 50);
  } catch {
    return [];
  }
}

function buildCompatibilityState(input: CompatibilityExportInput): CompatibilityState {
  const history = input.history.map(toSerializableHistoryItem).filter((item): item is HistoryItem => item !== null);
  return {
    schemaVersion: SCHEMA_VERSION,
    client: "webview2",
    updatedAt: Date.now(),
    settings: {
      proxyMode: normalizeProxyMode(input.proxyMode),
      proxyURL: input.proxyURL.trim(),
      theme: normalizeTheme(input.theme),
      fontScale: normalizeFontScale(input.fontScale),
      outputFormat: normalizeOutputFormat(input.outputFormat),
      frameCount: normalizeGIFFrameCount(input.frameCount),
      frameDurationMs: normalizeGIFFrameDurationMs(input.frameDurationMs),
      background: normalizeBackground(input.background),
      outputCompression: normalizeOutputCompression(input.outputCompression),
      inputFidelity: normalizeInputFidelity(input.inputFidelity),
      imageStyle: normalizeImageStyle(input.imageStyle),
      moderation: normalizeModeration(input.moderation),
      userIdentifier: normalizeUserIdentifier(input.userIdentifier),
      partialImages: normalizePartialImages(input.partialImages),
      protectStreamPreview: input.protectStreamPreview !== false,
      autoRetryEnabled: input.autoRetryEnabled !== false,
      autoRetryCount: normalizeAutoRetryCount(input.autoRetryCount),
      promptTemplates: normalizePromptTemplates(input.promptTemplates),
      outputDir: readLocalStorageString("gptcodex.outputDir"),
      promptHistory: cleanStringList(input.promptHistory, 50),
      presets: normalizePresets(input.presets),
      customAspectRatios: normalizeCustomAspectRatios(input.customAspectRatios),
      kernelRuntimeMode: normalizeKernelRuntimeMode(input.kernelRuntimeMode),
      trustedOutputRoots: loadTrustedOutputRoots(),
      savePromptSuppressed: readLocalStorageString("gptcodex.savePromptSuppressed") === "1",
      keepLogs: input.keepLogs === true,
      cleanupPreviewCacheOnExit: input.cleanupPreviewCacheOnExit === true,
      ignoredReleaseTag: readLocalStorageString("gptcodex.ignoredReleaseTag"),
      autoCheckAppUpdates: input.autoCheckAppUpdates !== false,
      completionSound: normalizeCompletionSoundConfig(input.completionSound),
      completionNotification: normalizeCompletionNotificationConfig(input.completionNotification),
      advancedFloatingPanel: readAdvancedFloatingPanelPrefs(),
    },
    profiles: normalizeProfiles(input.profiles),
    activeProfileId: input.activeProfileId || "",
    aiProfileId: input.aiProfileId || "",
    history,
    historyFull: history
      .filter((item) => typeof item.imageB64 === "string" && item.imageB64.trim())
      .map((item) => ({ id: item.id, imageB64: item.imageB64 as string })),
  };
}

function applyCompatibilityLocalStorage(state: CompatibilityState): void {
  const profiles = normalizeProfiles(state.profiles);
  writeLocalStorageJSON(PROFILES_LS_KEY, profiles);
  if (state.activeProfileId) writeLocalStorageString(ACTIVE_PROFILE_LS_KEY, state.activeProfileId);
  else removeLocalStorage(ACTIVE_PROFILE_LS_KEY);
  if (state.aiProfileId) writeLocalStorageString(AI_PROFILE_LS_KEY, state.aiProfileId);
  else removeLocalStorage(AI_PROFILE_LS_KEY);

  const settings = state.settings ?? {};
  if (settings.proxyMode) persistProxyConfig(normalizeProxyMode(settings.proxyMode), settings.proxyURL ?? "");
  if (settings.theme) writeLocalStorageString("gptcodex.theme", normalizeTheme(settings.theme));
  if (typeof settings.fontScale === "number") writeLocalStorageString("gptcodex.fontScale", String(normalizeFontScale(settings.fontScale)));
  if (settings.outputFormat) writeLocalStorageString("gptcodex.outputFormat", normalizeOutputFormat(settings.outputFormat));
  if (typeof settings.frameCount === "number") writeLocalStorageString("gptcodex.frameCount", String(normalizeGIFFrameCount(settings.frameCount)));
  if (typeof settings.frameDurationMs === "number") writeLocalStorageString("gptcodex.frameDurationMs", String(normalizeGIFFrameDurationMs(settings.frameDurationMs)));
  if (settings.background) writeLocalStorageString("gptcodex.background", normalizeBackground(settings.background));
  if (typeof settings.outputCompression === "number") writeLocalStorageString("gptcodex.outputCompression", String(normalizeOutputCompression(settings.outputCompression)));
  if (settings.inputFidelity) writeLocalStorageString("gptcodex.inputFidelity", normalizeInputFidelity(settings.inputFidelity));
  if (settings.imageStyle) writeLocalStorageString("gptcodex.imageStyle", normalizeImageStyle(settings.imageStyle));
  if (settings.moderation) writeLocalStorageString("gptcodex.moderation", normalizeModeration(settings.moderation));
  if (settings.userIdentifier !== undefined) writeLocalStorageString("gptcodex.userIdentifier", normalizeUserIdentifier(settings.userIdentifier));
  if (typeof settings.partialImages === "number") writeLocalStorageString("gptcodex.partialImages", String(normalizePartialImages(settings.partialImages)));
  if (settings.protectStreamPreview === false) writeLocalStorageString("gptcodex.protectStreamPreview", "0");
  else removeLocalStorage("gptcodex.protectStreamPreview");
  if (settings.autoRetryEnabled === false) writeLocalStorageString("gptcodex.autoRetryEnabled", "0");
  else removeLocalStorage("gptcodex.autoRetryEnabled");
  if (typeof settings.autoRetryCount === "number") writeLocalStorageString("gptcodex.autoRetryCount", String(normalizeAutoRetryCount(settings.autoRetryCount)));
  writeLocalStorageJSON("gptcodex.promptTemplates", normalizePromptTemplates(settings.promptTemplates ?? []));
  if (settings.outputDir?.trim()) writeLocalStorageString("gptcodex.outputDir", settings.outputDir.trim());
  else removeLocalStorage("gptcodex.outputDir");
  if (settings.kernelRuntimeMode) writeLocalStorageString("gptcodex.kernelRuntimeMode", normalizeKernelRuntimeMode(settings.kernelRuntimeMode));
  writeLocalStorageJSON("gptcodex.promptHistory", cleanStringList(settings.promptHistory ?? [], 50));
  writeLocalStorageJSON("gptcodex.presets", normalizePresets(settings.presets ?? []));
  persistCustomAspectRatios(normalizeCustomAspectRatios(settings.customAspectRatios ?? []));
  writeLocalStorageJSON("gptcodex.trustedOutputRoots", cleanStringList(settings.trustedOutputRoots ?? [], 100));
  if (settings.savePromptSuppressed) writeLocalStorageString("gptcodex.savePromptSuppressed", "1");
  else removeLocalStorage("gptcodex.savePromptSuppressed");
  if (settings.keepLogs) writeLocalStorageString("gptcodex.keepLogs", "1");
  else removeLocalStorage("gptcodex.keepLogs");
  if (settings.cleanupPreviewCacheOnExit) writeLocalStorageString("gptcodex.cleanupPreviewCacheOnExit", "1");
  else removeLocalStorage("gptcodex.cleanupPreviewCacheOnExit");
  if (typeof settings.ignoredReleaseTag === "string" && settings.ignoredReleaseTag.trim()) {
    writeLocalStorageString("gptcodex.ignoredReleaseTag", settings.ignoredReleaseTag.trim());
  } else {
    removeLocalStorage("gptcodex.ignoredReleaseTag");
  }
  // 旧版本导出的快照没有这一项，不改动本机的选择。
  if (typeof settings.autoCheckAppUpdates === "boolean") writeAutoCheckAppUpdates(settings.autoCheckAppUpdates);
  persistCompletionSoundConfig(normalizeCompletionSoundConfig(settings.completionSound));
  persistCompletionNotificationConfig(normalizeCompletionNotificationConfig(settings.completionNotification));
  if (settings.advancedFloatingPanel) {
    writeAdvancedFloatingPanelPrefs(settings.advancedFloatingPanel);
  }
}

async function persistCompatibilityHistory(state: CompatibilityState): Promise<void> {
  const items = state.history.map(toSerializableHistoryItem).filter((item): item is HistoryItem => item !== null);
  await persistImportedHistory(items, state.historyFull ?? []);
  // Older clients may export only their visible page. Merge that snapshot;
  // absence from a configuration import is not an explicit history deletion.
}

function normalizeCompatibilityState(raw: unknown): CompatibilityState | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, any>;
  return {
    schemaVersion: typeof source.schemaVersion === "number" ? source.schemaVersion : SCHEMA_VERSION,
    client: typeof source.client === "string" ? source.client : undefined,
    updatedAt: typeof source.updatedAt === "number" ? source.updatedAt : 0,
    settings: normalizeSettings(source.settings),
    profiles: normalizeProfiles(Array.isArray(source.profiles) ? source.profiles : []),
    activeProfileId: typeof source.activeProfileId === "string" ? source.activeProfileId : "",
    aiProfileId: typeof source.aiProfileId === "string" ? source.aiProfileId : "",
    history: (Array.isArray(source.history) ? source.history : [])
      .map(toSerializableHistoryItem)
      .filter((item): item is HistoryItem => item !== null),
    historyFull: (Array.isArray(source.historyFull) ? source.historyFull : [])
      .map((item: any) => ({
        id: typeof item?.id === "string" ? item.id : "",
        imageB64: typeof item?.imageB64 === "string" ? item.imageB64 : "",
      }))
      .filter((item: { id: string; imageB64: string }) => item.id && item.imageB64),
  };
}

function normalizeSettings(raw: unknown): CompatibilityState["settings"] {
  const source = raw && typeof raw === "object" ? raw as Record<string, any> : {};
  return {
    proxyMode: normalizeProxyMode(source.proxyMode),
    proxyURL: typeof source.proxyURL === "string" ? source.proxyURL : "",
    theme: normalizeTheme(source.theme),
    fontScale: normalizeFontScale(source.fontScale),
    outputFormat: normalizeOutputFormat(source.outputFormat),
    frameCount: normalizeGIFFrameCount(source.frameCount),
    frameDurationMs: normalizeGIFFrameDurationMs(source.frameDurationMs),
    background: normalizeBackground(source.background),
    outputCompression: normalizeOutputCompression(source.outputCompression),
    inputFidelity: normalizeInputFidelity(source.inputFidelity),
    imageStyle: normalizeImageStyle(source.imageStyle),
    moderation: normalizeModeration(source.moderation),
    userIdentifier: normalizeUserIdentifier(source.userIdentifier),
    partialImages: normalizePartialImages(source.partialImages),
    protectStreamPreview: source.protectStreamPreview !== false,
    autoRetryEnabled: source.autoRetryEnabled !== false,
    autoRetryCount: normalizeAutoRetryCount(source.autoRetryCount),
    promptTemplates: normalizePromptTemplates(source.promptTemplates ?? []),
    outputDir: typeof source.outputDir === "string" ? source.outputDir : "",
    promptHistory: cleanStringList(source.promptHistory ?? [], 50),
    presets: normalizePresets(source.presets ?? []),
    customAspectRatios: normalizeCustomAspectRatios(source.customAspectRatios ?? []),
    kernelRuntimeMode: normalizeKernelRuntimeMode(source.kernelRuntimeMode),
    trustedOutputRoots: cleanStringList(source.trustedOutputRoots ?? [], 100),
    savePromptSuppressed: source.savePromptSuppressed === true,
    keepLogs: source.keepLogs === true,
    cleanupPreviewCacheOnExit: source.cleanupPreviewCacheOnExit === true,
    ignoredReleaseTag: typeof source.ignoredReleaseTag === "string" ? source.ignoredReleaseTag.trim() : "",
    autoCheckAppUpdates: typeof source.autoCheckAppUpdates === "boolean" ? source.autoCheckAppUpdates : undefined,
    completionSound: normalizeCompletionSoundConfig(source.completionSound),
    completionNotification: normalizeCompletionNotificationConfig(source.completionNotification),
    advancedFloatingPanel: normalizeAdvancedFloatingPanelPrefs(source.advancedFloatingPanel),
  };
}

function normalizeProfiles(raw: unknown[]): UpstreamProfile[] {
  return raw.map((item) => tryParseProfile(item)).filter((profile): profile is UpstreamProfile => profile !== null);
}

function toSerializableHistoryItem(raw: unknown): HistoryItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, any>;
  const id = typeof item.id === "string" ? item.id.trim() : "";
  const prompt = typeof item.prompt === "string" ? item.prompt : "";
  const createdAt = typeof item.createdAt === "number" ? item.createdAt : 0;
  if (!id || !createdAt) return null;
  return {
    id,
    imageId: stringOrUndefined(item.imageId),
    previewUrl: stringOrUndefined(item.previewUrl),
    fullUrl: stringOrUndefined(item.fullUrl),
    previewPath: stringOrUndefined(item.previewPath),
    thumbPath: stringOrUndefined(item.thumbPath),
    previewWidth: numberOrUndefined(item.previewWidth),
    previewHeight: numberOrUndefined(item.previewHeight),
    imageB64: stringOrUndefined(item.imageB64),
    imageBlob: null,
    previewBlob: null,
    previewOnly: item.previewOnly === true,
    prompt,
    revisedPrompt: stringOrUndefined(item.revisedPrompt),
    mode: item.mode === "edit" ? "edit" : "generate",
    size: normalizeSize(item.size),
    quality: normalizeQuality(item.quality),
    outputFormat: normalizeOutputFormat(item.outputFormat),
    frameCount: normalizeGIFFrameCount(item.frameCount),
    frameDurationMs: normalizeGIFFrameDurationMs(item.frameDurationMs),
    parentId: stringOrUndefined(item.parentId),
    createdAt,
    seed: numberOrUndefined(item.seed),
    negativePrompt: stringOrUndefined(item.negativePrompt),
    background: backgroundOrUndefined(item.background),
    outputCompression: numberOrUndefined(item.outputCompression),
    inputFidelity: inputFidelityOrUndefined(item.inputFidelity),
    imageStyle: imageStyleOrUndefined(item.imageStyle),
    moderation: moderationOrUndefined(item.moderation),
    styleTag: stringOrUndefined(item.styleTag),
    batchIndex: numberOrUndefined(item.batchIndex),
    previewSlotIndex: numberOrUndefined(item.previewSlotIndex),
    elapsedSec: numberOrUndefined(item.elapsedSec),
    upstreamProfileId: stringOrUndefined(item.upstreamProfileId),
    upstreamName: stringOrUndefined(item.upstreamName),
    upstreamModel: stringOrUndefined(item.upstreamModel),
    sourcePaths: cleanStringList(item.sourcePaths, 32),
    savedPath: stringOrUndefined(item.savedPath),
    rawPath: stringOrUndefined(item.rawPath),
  };
}

function historyFingerprint(item: HistoryItem) {
  return {
    id: item.id,
    imageId: item.imageId,
    savedPath: item.savedPath,
    previewPath: item.previewPath,
    thumbPath: item.thumbPath,
    rawPath: item.rawPath,
    prompt: item.prompt,
    revisedPrompt: item.revisedPrompt,
    mode: item.mode,
    size: item.size,
    quality: item.quality,
    outputFormat: item.outputFormat,
    frameCount: normalizeGIFFrameCount(item.frameCount),
    frameDurationMs: normalizeGIFFrameDurationMs(item.frameDurationMs),
    createdAt: item.createdAt,
    seed: item.seed,
    negativePrompt: item.negativePrompt,
    background: item.background,
    outputCompression: item.outputCompression,
    inputFidelity: item.inputFidelity,
    imageStyle: item.imageStyle,
    moderation: item.moderation,
    styleTag: item.styleTag,
    batchIndex: item.batchIndex,
    previewSlotIndex: item.previewSlotIndex,
    elapsedSec: item.elapsedSec,
    upstreamProfileId: item.upstreamProfileId,
    upstreamName: item.upstreamName,
    upstreamModel: item.upstreamModel,
    sourcePaths: item.sourcePaths,
    imageB64: item.imageB64,
  };
}

function cloneExportInput(input: CompatibilityExportInput): CompatibilityExportInput {
  return {
    history: input.history.map((item) => ({ ...item, imageBlob: null, previewBlob: null })),
    profiles: input.profiles.map((profile) => ({ ...profile })),
    activeProfileId: input.activeProfileId,
    aiProfileId: input.aiProfileId,
    proxyMode: input.proxyMode,
    proxyURL: input.proxyURL,
    theme: input.theme,
    fontScale: input.fontScale,
    outputFormat: input.outputFormat,
    frameCount: normalizeGIFFrameCount(input.frameCount),
    frameDurationMs: normalizeGIFFrameDurationMs(input.frameDurationMs),
    background: input.background,
    outputCompression: input.outputCompression,
    inputFidelity: input.inputFidelity,
    imageStyle: input.imageStyle,
    moderation: input.moderation,
    userIdentifier: input.userIdentifier,
    partialImages: input.partialImages,
    protectStreamPreview: input.protectStreamPreview,
    autoRetryEnabled: input.autoRetryEnabled,
    autoRetryCount: input.autoRetryCount,
    promptTemplates: input.promptTemplates.map((item) => ({ ...item })),
    promptHistory: [...input.promptHistory],
    presets: input.presets.map((preset) => ({ ...preset })),
    customAspectRatios: input.customAspectRatios.map((ratio) => ({ ...ratio })),
    kernelRuntimeMode: input.kernelRuntimeMode,
    keepLogs: input.keepLogs,
    cleanupPreviewCacheOnExit: input.cleanupPreviewCacheOnExit,
    ignoredReleaseTag: input.ignoredReleaseTag,
    autoCheckAppUpdates: input.autoCheckAppUpdates,
    completionSound: normalizeCompletionSoundConfig(input.completionSound),
    completionNotification: normalizeCompletionNotificationConfig(input.completionNotification),
  };
}

export function readIgnoredReleaseTag(): string {
  return readLocalStorageString("gptcodex.ignoredReleaseTag");
}

export function writeIgnoredReleaseTag(value: string): void {
  const trimmed = value.trim();
  if (trimmed) writeLocalStorageString("gptcodex.ignoredReleaseTag", trimmed);
  else removeLocalStorage("gptcodex.ignoredReleaseTag");
}

// 自动检查更新默认开启，只在关闭时记录 "0"。
export function readAutoCheckAppUpdates(): boolean {
  return readLocalStorageString(AUTO_CHECK_APP_UPDATES_KEY) !== "0";
}

export function writeAutoCheckAppUpdates(value: boolean): void {
  if (value) removeLocalStorage(AUTO_CHECK_APP_UPDATES_KEY);
  else writeLocalStorageString(AUTO_CHECK_APP_UPDATES_KEY, "0");
}

function advancedFloatingPanelStorageKey(): string {
  return `gptcodex.advancedFloatingPanel.${targetPlatform}`;
}

function normalizeAdvancedFloatingPanelPrefs(raw: unknown): AdvancedFloatingPanelPrefs | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const source = raw as Record<string, any>;
  const x = typeof source.x === "number" && Number.isFinite(source.x) ? Math.round(source.x) : undefined;
  const y = typeof source.y === "number" && Number.isFinite(source.y) ? Math.round(source.y) : undefined;
  const groupsSource = source.groups && typeof source.groups === "object" ? source.groups as Record<string, unknown> : {};
  const groups = Object.fromEntries(
    Object.entries(groupsSource)
      .filter(([key, value]) => typeof key === "string" && key.trim() && typeof value === "boolean")
      .map(([key, value]) => [key.trim(), value as boolean]),
  );
  if (x === undefined && y === undefined && Object.keys(groups).length === 0) return undefined;
  return {
    x,
    y,
    groups,
  };
}

function readAdvancedFloatingPanelPrefs(): AdvancedFloatingPanelPrefs | undefined {
  const raw = readLocalStorageString(advancedFloatingPanelStorageKey());
  if (!raw) return undefined;
  try {
    return normalizeAdvancedFloatingPanelPrefs(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

function writeAdvancedFloatingPanelPrefs(value: AdvancedFloatingPanelPrefs): void {
  const normalized = normalizeAdvancedFloatingPanelPrefs(value);
  if (!normalized) {
    removeLocalStorage(advancedFloatingPanelStorageKey());
    return;
  }
  writeLocalStorageJSON(advancedFloatingPanelStorageKey(), normalized);
}

function normalizePresets(raw: unknown): Preset[] {
  if (!Array.isArray(raw)) return [];
  const out: Preset[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const source = item as Record<string, any>;
    const id = typeof source.id === "string" ? source.id : "";
    const name = typeof source.name === "string" ? source.name.trim() : "";
    if (!id || !name) continue;
    out.push({
      id,
      name,
      size: normalizeSize(source.size),
      quality: normalizeQuality(source.quality),
      outputFormat: normalizeOutputFormat(source.outputFormat),
      frameCount: normalizeGIFFrameCount(source.frameCount),
      frameDurationMs: normalizeGIFFrameDurationMs(source.frameDurationMs),
      negativePrompt: typeof source.negativePrompt === "string" ? source.negativePrompt : "",
      background: source.background === undefined ? undefined : normalizeBackground(source.background),
      outputCompression: source.outputCompression === undefined ? undefined : normalizeOutputCompression(source.outputCompression),
      inputFidelity: source.inputFidelity === undefined ? undefined : normalizeInputFidelity(source.inputFidelity),
      imageStyle: source.imageStyle === undefined ? undefined : normalizeImageStyle(source.imageStyle),
      moderation: source.moderation === undefined ? undefined : normalizeModeration(source.moderation),
      styleTag: typeof source.styleTag === "string" ? source.styleTag : undefined,
      editAutoAspectResolution: normalizeAutoAspectResolutionPreset(source.editAutoAspectResolution),
      kernelRuntimeMode: normalizeKernelRuntimeMode(source.kernelRuntimeMode),
      batchCount: normalizeBatchCount(source.batchCount),
      // 绑定的渠道：只收字符串，别处（应用预设时）再看这个渠道还在不在。
      profileId: typeof source.profileId === "string" && source.profileId.trim() ? source.profileId.trim() : undefined,
    });
  }
  return out;
}

function normalizeAutoAspectResolutionPreset(value: unknown): AutoAspectResolutionPreset {
  return value === "256" || value === "512" || value === "1k" || value === "2k" || value === "4k"
    ? value
    : "";
}

function normalizeTheme(value: unknown): ThemeMode {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

function normalizeKernelRuntimeMode(value: unknown): KernelRuntimeMode {
  return value === "local" || value === "remote" || value === "auto" ? value : "auto";
}

function normalizeOutputFormat(value: unknown): OutputFormatValue {
  return value === "jpeg" || value === "webp" || value === "gif" || value === "svg" || value === "png" ? value : "png";
}

function normalizeBackground(value: unknown): BackgroundValue {
  return value === "opaque" || value === "transparent" || value === "auto" ? value : "auto";
}

function normalizeOutputCompression(value: unknown): number {
  if (value === null || value === undefined || value === "") return 100;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 100;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function normalizeInputFidelity(value: unknown): InputFidelityValue {
  return value === "low" || value === "high" || value === "auto" ? value : "auto";
}

function normalizeImageStyle(value: unknown): ImageStyleValue {
  return value === "vivid" || value === "natural" || value === "default" ? value : "default";
}

function normalizeModeration(value: unknown): ModerationValue {
  return value === "auto" ? "auto" : "low";
}

function normalizeUserIdentifier(value: unknown): string {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  return Array.from(trimmed).slice(0, 64).join("");
}

function normalizePartialImages(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return 1;
  return Math.max(0, Math.min(3, Math.floor(numeric)));
}

function normalizeSize(value: unknown): HistoryItem["size"] {
  return typeof value === "string" && value.trim() ? value.trim() as HistoryItem["size"] : "1024x1024";
}

function normalizeQuality(value: unknown): HistoryItem["quality"] {
  return value === "auto" || value === "high" || value === "low" || value === "medium" || value === "xhigh" || value === "max" || value === "standard" || value === "hd"
    ? value
    : "medium";
}

function normalizeFontScale(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0.5 && n < 2 ? n : 1;
}

function normalizeBatchCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(9, Math.floor(n)) : 1;
}

export function normalizeEditSourceMode(value: unknown): EditSourceMode {
  return value === "batch" ? "batch" : "manual";
}

export function normalizeBatchProcess(value: unknown): BatchProcessConfig {
  const source = value && typeof value === "object" ? value as Record<string, any> : {};
  const discoveredSources: BatchProcessConfig["discoveredSources"] = [];
  if (Array.isArray(source.discoveredSources)) {
    for (const item of source.discoveredSources) {
      const path = typeof item?.path === "string" ? item.path.trim() : "";
      const name = typeof item?.name === "string" ? item.name.trim() : "";
      if (!path || !name) continue;
      discoveredSources.push({
        path,
        name,
        size: Number.isFinite(Number(item?.size)) ? Math.max(0, Math.floor(Number(item.size))) : 0,
        previewUrl: typeof item?.previewUrl === "string" ? item.previewUrl : undefined,
        previewWidth: Number.isFinite(Number(item?.previewWidth)) ? Math.floor(Number(item.previewWidth)) : undefined,
        previewHeight: Number.isFinite(Number(item?.previewHeight)) ? Math.floor(Number(item.previewHeight)) : undefined,
      });
    }
  }
  return {
    enabled: source.enabled === true,
    inputDir: typeof source.inputDir === "string" ? source.inputDir.trim() : "",
    outputMode: source.outputMode === "custom_dir" ? "custom_dir" : "source_dir",
    outputDir: typeof source.outputDir === "string" ? source.outputDir.trim() : "",
    concurrency: Number.isFinite(Number(source.concurrency)) ? Math.max(1, Math.min(9, Math.floor(Number(source.concurrency)))) : 2,
    retryOnFailure: source.retryOnFailure === true,
    fileNamePrefix: typeof source.fileNamePrefix === "string" && source.fileNamePrefix.trim() ? source.fileNamePrefix.trim() : "processed-",
    autoAspectResolution: source.autoAspectResolution === "256" || source.autoAspectResolution === "512" || source.autoAspectResolution === "1k" || source.autoAspectResolution === "2k" || source.autoAspectResolution === "4k"
      ? source.autoAspectResolution
      : "",
    discoveredSources,
  };
}

function cleanStringList(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(
    raw.map((item) => typeof item === "string" ? item.trim() : "").filter(Boolean),
  )).slice(0, max);
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function moderationOrUndefined(value: unknown): ModerationValue | undefined {
  return value === "auto" || value === "low" ? value : undefined;
}

function backgroundOrUndefined(value: unknown): BackgroundValue | undefined {
  return value === "auto" || value === "opaque" || value === "transparent" ? value : undefined;
}

function inputFidelityOrUndefined(value: unknown): InputFidelityValue | undefined {
  return value === "auto" || value === "low" || value === "high" ? value : undefined;
}

function imageStyleOrUndefined(value: unknown): ImageStyleValue | undefined {
  return value === "default" || value === "vivid" || value === "natural" ? value : undefined;
}

function readLocalMarker(): number {
  const raw = readLocalStorageString(MARKER_KEY);
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

function writeLocalMarker(value: number): void {
  writeLocalStorageString(MARKER_KEY, String(Math.max(0, Math.floor(value))));
}

function readLocalStorageString(key: string): string {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}

function writeLocalStorageString(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch {}
}

function writeLocalStorageJSON(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

function removeLocalStorage(key: string): void {
  try { localStorage.removeItem(key); } catch {}
}
