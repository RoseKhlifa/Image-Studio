import { planPromptList } from "./promptList";
import { streamUpdates } from "../lib/streamUpdates.ts";
import { mergeHistoryItems } from "../lib/history";
import { createFailureAlertGate } from "../lib/failureAlert";
import { cleanReferencePaths } from "../lib/historyReferences";
import { create } from "zustand";
import {
  DEFAULT_AUTO_RETRY_COUNT,
  DEFAULT_GIF_FRAME_COUNT,
  DEFAULT_GIF_FRAME_DURATION_MS,
  normalizeGIFFrameCount,
  normalizeGIFFrameDurationMs,
  normalizeAutoRetryCount,
} from "../../../../shared/kernel/requestModel.js";
import {
  SaveBatchOutput,
  EventsOn,
  EventsOff,
  Generate as wailsGenerate,
  Edit as wailsEdit,
  OptimizePrompt as wailsOptimizePrompt,
  Cancel as wailsCancel,
  GetOutputDir,
  DeleteStoredAPIKey,
  GetStoredAPIKey,
  OpenMaskImageDialog,
  SetStoredAPIKey,
  RegisterMediaAsset,
  RegisterImportedImageAsset,
  ReadImageAsBase64,
  SetKeepLogsEnabled,
  SetCleanupPreviewCacheOnExitEnabled,
  SetOutputDir,
  CancelAppUpdate,
  CheckForAppUpdate,
  CheckForAppUpdateManually,
  ConsumeAppUpdateOutcome,
  GetAppUpdateStatus,
  InstallAppUpdate,
  OnAppUpdateStatus,
  StartAppUpdate,
  WriteAppUpdateProbe,
  GetConfigBackupInfo,
  PickConfigBackup,
  ReadOwnConfigBackup,
  UsePickedConfigBackup,
  WriteConfigBackup,
  ChooseConfigBackupFile,
  canBackupConfigToDevice,
  probeCurrentUpstream,
  setKernelRuntimeMode,
} from "../platform/runtime/host";
import type { backend } from "../../wailsjs/go/models";
import {
  APIMode,
  AppUpdateInfo,
  BatchProcessResultLink,
  BatchProcessSourceImage,
  BackgroundValue,
  EditSourceMode,
  HistoryItem,
  ImageStyleValue,
  InputFidelityValue,
  KernelRuntimeMode,
  LoopGenerationConfig,
  ModerationValue,
  Mode,
  OutputFormatValue,
  Preset,
  ProgressInfo,
  PromptTemplate,
  QualityValue,
  RequestPolicy,
  SizeValue,
  SourceImage,
  ThemeMode,
  Toast,
  UpstreamProfile,
  Workspace,
} from "../types/domain";
import {
  clearLegacyAPIKeys,
  loadLegacyModeAPIKey,
  loadLegacySharedAPIKey,
  loadTrustedOutputRoots,
  persistHistoryItem,
  persistHistoryItems,
  rememberTrustedOutputRoot,
  loadAllHistory,
  loadHistoryPage,
  webHistoryImportState,
  type HistoryPageResult,
} from "../lib/storage";
import { requestPersistentStorage, warnIfStorageLow } from "../lib/storageHealth.ts";
import {
  configSnapshotInputChanged,
  createCompatibilityExportChangeDetector,
  importCompatibilityStateIfNewer,
  readAutoCheckAppUpdates,
  readIgnoredReleaseTag,
  scheduleCompatibilityExport,
  writeAutoCheckAppUpdates,
  writeIgnoredReleaseTag,
} from "../lib/compatState";
import { IDLE_APP_UPDATE_STATUS } from "../lib/appUpdate.ts";
import { INITIAL_CONFIG_BACKUP_STATE, readAutoBackupConfig } from "../lib/configBackup.ts";
import { appVersion } from "../lib/version.ts";
import { normalizeSavePromptRequest, type SavePromptRequest } from "../lib/savePromptState";
import { detectImageMimeTypeFromBase64, prioritizeImageSource } from "../lib/images";
import {
  createFullEditableMaskDataURL,
  loadImageDimensionsFromSource,
  normalizeImportedMaskDataURL,
  renderMaskPNGDataURL,
  type MaskDimensions,
} from "../lib/maskEditor";
import {
  readSavePromptSuppressed,
  writeSavePromptSuppressed,
} from "../lib/savePromptPreference";
import {
  readEmbedImageParams,
  writeEmbedImageParams,
} from "../lib/embedImageParams";
import {
  normalizeCompletionSoundConfig,
  playCompletionSound,
  persistCompletionSoundConfig,
  readCompletionSoundConfig,
  shouldPlayCompletionSound,
} from "../lib/completionSound";
import {
  normalizeCompletionNotificationConfig,
  persistCompletionNotificationConfig,
  readCompletionNotificationConfig,
  readSystemNotificationPermission,
  requestSystemNotificationPermission,
  shouldSendCompletionNotification,
  showSystemNotification,
} from "../lib/completionNotification";
import {
  persistPromptTemplates,
  readStoredPromptTemplates,
} from "../lib/promptTemplates";
import {
  loadCustomAspectRatios,
  makeCustomAspectRatio,
  MAX_CUSTOM_ASPECT_RATIOS,
  persistCustomAspectRatios,
} from "../lib/customAspectRatios.ts";
import {
  cleanBaseURL,
} from "../lib/security";
import { loadProxyConfig, normalizeProxyMode, persistProxyConfig } from "../lib/proxy";
import {
  detectTranslateTarget,
  promptTranslationRevertText,
  translateTargetLabel,
} from "../lib/promptTranslate.ts";
import {
  clearedPromptRestoreText,
  promptToKeepOnClear,
  shouldForgetClearedPrompt,
} from "../lib/promptClear.ts";
import {
  aiChannelUnavailableReason,
  describeAIChannel,
  duplicateProfile as cloneProfile,
  genProfileId,
  keyringUserFor,
  normalizeAIProfileId,
  pickAIProfile,
  pickActiveProfile,
} from "../lib/profiles";
import { readLastBatch, rememberBatch } from "./batchPreferences";
import { isMac, readRuntimePlatformState } from "../platform";
import { dispatchFullscreenResize, setNativeFullscreen } from "../platform/nativeFullscreen";
import {
  activeRuntimePatch,
  completeWorkspaceJob,
  apiModeLabel,
  defaultBatchProcessConfig,
  defaultLoopGenerationConfig,
  normalizeAutoAspectResolutionPreset,
  normalizeBatchCount,
  normalizeBatchProcessConcurrency,
  normalizeBatchProcessConfig,
  normalizeConcurrencyLimit,
  normalizeLoopGenerationConcurrency,
  normalizeLoopGenerationConfig,
  normalizeLoopGenerationCount,
  patchWorkspaceRuntime,
  workspaceRuntimeFromState,
  workspaceRunningCount,
  type APIModeValue,
  type RunningJobMeta,
  type WorkspacePatch,
} from "./workspaceRuntime";
import { getStreamPreviewDisableReason } from "./streamPreviewPolicy";
import {
  buildAspectSizeSelection,
  buildExactSizeValue,
  buildReferenceResolutionSizeSelection,
  buildCustomAspectValue,
  deriveAspectPreset,
  deriveResolutionPreset,
  formatSizeValue,
  isBuiltInAspectRatio,
  normalizeResolutionSelection,
  normalizeSizeSelection,
  supportsPreciseSizeControl,
} from "../components/panel/sizeCapabilities";
import { normalizeQualitySelection } from "../components/panel/panelOptions";
import { buildMacWorkspacePreview, buildWindowsRightRailPreview, readPreviewScenario } from "../app/dev/previewData";
import {
  applyTheme,
  augmentPromptWithAnnotations,
  clearLegacyModeLocalStorage,
  genId,
  imageDims,
  loadModeConfig,
  loadImageDims,
  loadStoredActiveProfileId,
  loadStoredAIProfileId,
  loadStoredProfiles,
  persistActiveProfileId,
  persistAIProfileId,
  persistProfiles,
  registerTrustedOutputRoots,
  stripDataURLPrefix,
  tempDataURLFromB64,
} from "./studioStore.shared";
import type { BatchRetryState, ModeConfig, PromptOptimizeRequest, RunSlotState, Stroke, StudioState, UndoEntry } from "./studioStore.types";
import {
  cryptoIDFallback,
  ensureFullHistoryItem as ensureFullHistoryItemRuntime,
  historyItemsByIds,
  materializeHistoryItem as materializeHistoryItemRuntime,
  STYLE_SUFFIXES,
  withMediaAssetRef,
} from "./studioStore.runtime";
import { createMediaActions } from "./studioStore.media";
import { createProfileActions, profileHeaders } from "./studioStore.profiles";
import { createAppUpdateActions } from "./studioStore.appUpdate";
import { createConfigBackupActions } from "./studioStore.configBackup";
import { createWorkspaceActions } from "./studioStore.workspaces";
import { createImageActions } from "./studioStore.images";
import { createCompareActions, initialCompareState } from "./studioStore.compare";
import { createOutpaintActions, initialOutpaintState } from "./studioStore.outpaint";
import { createWorkflowActions, initialWorkflowState } from "./studioStore.workflow";
import { createEditInputActions, prepareAnnotationGuide } from "./studioStore.editInputs";
import { applyAnnotationGuidePrompt, countDrawableAnnotations } from "../lib/annotationGuide";
import { applySourceRoles } from "../lib/sourceRoles";
import { createRunQueueModule, initialRunQueueState } from "./studioStore.runQueue";
import { retryRequestFields, takeRetryProfileTarget } from "./retryWithProfile";
import {
  buildRunSlotVariants,
  expandPromptVariants,
  parsePromptVariants,
  promptVariantConflictReason,
  promptVariantLimitReason,
  variantSlotIndex,
  type PromptVariant,
  type RunSlotVariants,
} from "../lib/promptVariants";
import {
  batchConflictReason,
  batchProcessEnabledFor,
  captureSubmitInput,
  confirmPlannedRun,
  loopEnabledFor,
  plannedRunImageCount,
} from "./submitInput";
import { applyEditKeep } from "../lib/editKeep";
import {
  buildRunSlotCompare,
  compareBlockReason,
  comparePerProfile,
  compareSlotIndex,
  resolveCompareProfiles,
  type RunSlotCompare,
} from "../lib/compareRun";
import { requestModelSlot } from "../lib/modelChoices";
import { saveHistoryItemToDirectory } from "../lib/saveResultImage";
import { describeUpstreamError, upstreamErrorHeadline } from "../lib/upstreamErrors";
import { createUpstreamRunTracker, upstreamHost, type UpstreamRun, type UpstreamTarget } from "../lib/upstreamRuns";
import { recordUpstreamRuns } from "../lib/upstreamRunStore";
import {
  currentImageIdForWorkspaceSnapshot,
  removeStreamPreview,
  restoreCurrentImageAfterPreviewError,
  streamPreviewStatePatch,
  type StreamPreviewPayload,
} from "./studioStore.streamPreview";
import type { GenerateOptionsLike } from "../platform/runtime/hostTypes";

type RuntimeGenerateOptions = GenerateOptionsLike & {
  sourceImages?: Array<SourceImage | BatchProcessSourceImage>;
};

type JobSnapshot = {
  chat?: import("./studioStore.types").ChatRun;
  failureAlert: (message: string) => boolean;
  workspaceId: string;
  apiMode: APIModeValue;
  // 请求发往哪个上游，上游统计按它归类；主上游失败后可能改发备用上游。
  upstream: { primary: UpstreamTarget; fallback: UpstreamTarget | null };
  // 历史里记的渠道模型，和输入框模型切换里显示的一致（统计里记的是生图模型字段）。
  upstreamModels: { primary: string; fallback: string };
  batchIndex: number;
  previewSlotIndex?: number;
  size: SizeValue;
  quality: QualityValue;
  outputFormat: OutputFormatValue;
  sources: SourceImage[];
  currentImage: HistoryItem | null;
  styleTag: string;
  loopGeneration: LoopGenerationConfig;
  editSourceMode: EditSourceMode;
  promptListIndex?: number;
  batchProcessLink?: BatchProcessResultLink;
};

type LaunchOneJobHooks = {
  onSettled?: (status: "success" | "error") => void;
};

type LoopRunController = {
  workspaceId: string;
  totalJobs: number;
  maxConcurrent: number;
  launchedJobs: number;
  // 正在占用的格子序号。循环出图复用格子,先结束的任务空出来的那个
  // 格子给下一个任务用,不能按发起顺序轮流取,否则两路任务会抢同一格。
  busySlots: Set<number>;
  mode: Mode;
  payload: RuntimeGenerateOptions;
  snapshotBase: Omit<JobSnapshot, "batchIndex">;
  listRows?: { index: number; prompt: string }[];
  perRow?: number;
  batchSources?: BatchProcessSourceImage[];
  batchOutputDir?: string;
  batchOutputPrefix?: string;
  batchAutoAspectResolution?: Exclude<import("../types/domain").BatchProcessAutoAspectResolution, ""> | "";
  batchCapabilityInput?: {
    apiMode: APIMode;
    requestPolicy: RequestPolicy;
    imageModelID?: string;
  };
  batchCustomAspectRatios?: import("../types/domain").CustomAspectRatio[];
  stopped: boolean;
};

const loopRunControllers = new Map<string, LoopRunController>();

function stopLoopRun(workspaceId: string): void {
  const controller = loopRunControllers.get(workspaceId);
  if (controller) controller.stopped = true;
  loopRunControllers.delete(workspaceId);
}

// 对比出图要发的渠道和各自的 Key。当前渠道的 Key 已经在内存里，其余的从凭据管理器读。
async function loadCompareTargets(
  input: Pick<StudioState, "profiles" | "compareProfileIds" | "activeProfileId" | "apiKey">,
): Promise<Array<{ profile: UpstreamProfile; apiKey: string }>> {
  const profiles = resolveCompareProfiles(input.profiles, input.compareProfileIds);
  return Promise.all(profiles.map(async (profile) => ({
    profile,
    apiKey: profile.id === input.activeProfileId
      ? input.apiKey.trim()
      : String(await GetStoredAPIKey(keyringUserFor(profile.id)).catch(() => "")).trim(),
  })));
}

// ---- 运行格子 ----
// 先按并发数分配格子。批处理后续按源图递增，失败的格子留在原位。
// 启动时顺手丢掉已经关掉的标签页那几份。
function beginRunSlots(
  state: StudioState,
  workspaceId: string,
  count: number,
  // 这一轮每个格子要标什么：对比出图标渠道，提示词变量标组合。普通出图都没有。
  labels?: { compare?: RunSlotCompare; variants?: RunSlotVariants },
): Record<string, RunSlotState> {
  const next: Record<string, RunSlotState> = {};
  for (const workspace of state.workspaces) {
    const existing = state.runSlots[workspace.id];
    if (existing && workspace.id !== workspaceId) next[workspace.id] = existing;
  }
  next[workspaceId] = {
    count: Math.max(1, Math.floor(count) || 1),
    failures: {},
    ...(labels?.compare ? { compare: labels.compare } : {}),
    ...(labels?.variants ? { variants: labels.variants } : {}),
  };
  return next;
}

function patchRunSlotFailures(
  runSlots: Record<string, RunSlotState>,
  workspaceId: string,
  slotIndex: number,
  message: string | null,
): Record<string, RunSlotState> {
  const previous = runSlots[workspaceId];
  const failures = { ...(previous?.failures ?? {}) };
  if (message === null) {
    if (!(slotIndex in failures)) return runSlots;
    delete failures[slotIndex];
  } else {
    if (failures[slotIndex] === message) return runSlots;
    failures[slotIndex] = message;
  }
  return {
    ...runSlots,
    [workspaceId]: { ...previous, count: Math.max(previous?.count ?? 0, slotIndex + 1), failures },
  };
}

// 用户主动取消不算失败,不往格子上记(和 createFailureAlertGate 里那条判断
// 保持一致:取消从来不弹失败提示)。
const CANCELLED_JOB_MESSAGE = /\b(?:context canceled|cancelled|canceled|AbortError)\b|已取消|用户取消/i;

function recordRunSlotFailure(workspaceId: string, slotIndex: number | undefined, message: string): void {
  if (typeof slotIndex !== "number" || !Number.isInteger(slotIndex) || slotIndex < 0) return;
  const short = message.trim().replace(/\s+/g, " ") || "未知错误";
  useStudioStore.setState((state) => ({
    runSlots: patchRunSlotFailures(state.runSlots, workspaceId, slotIndex, short),
  }));
}

// 批处理里没画出来 / 没存进去的源图，跑完后可以只补这几张。
function noteBatchRetry(workspaceId: string, patch: Partial<BatchRetryState>): void {
  useStudioStore.setState((state) => {
    const previous = state.batchRetry[workspaceId] ?? { regenerate: [], resave: [] };
    return {
      batchRetry: {
        ...state.batchRetry,
        [workspaceId]: {
          regenerate: [...previous.regenerate, ...(patch.regenerate ?? [])],
          resave: [...previous.resave, ...(patch.resave ?? [])],
        },
      },
    };
  });
}

function batchRetryWithout(state: StudioState, workspaceId: string): Record<string, BatchRetryState> {
  if (!(workspaceId in state.batchRetry)) return state.batchRetry;
  const next = { ...state.batchRetry };
  delete next[workspaceId];
  return next;
}

// 循环出图会复用格子:新任务占上来就把上一轮的失败记录清掉。
function clearRunSlotFailure(workspaceId: string, slotIndex: number | undefined): void {
  if (typeof slotIndex !== "number" || !Number.isInteger(slotIndex) || slotIndex < 0) return;
  useStudioStore.setState((state) => ({
    runSlots: patchRunSlotFailures(state.runSlots, workspaceId, slotIndex, null),
  }));
}

// 取一个空闲格子:并发闸门保证空闲格子一定存在。
function takeFreeRunSlot(controller: LoopRunController): number {
  const limit = Math.max(1, controller.maxConcurrent);
  let index = 0;
  while (index < limit && controller.busySlots.has(index)) index += 1;
  const slot = index < limit ? index : controller.launchedJobs % limit;
  controller.busySlots.add(slot);
  return slot;
}

function launchQueuedLoopJobs(controller: LoopRunController): void {
  if (controller.stopped) return;
  const state = useStudioStore.getState();
  const workspaceExists = state.activeWorkspaceId === controller.workspaceId
    || state.workspaces.some((workspace) => workspace.id === controller.workspaceId);
  if (!workspaceExists) {
    stopLoopRun(controller.workspaceId);
    return;
  }
  const runtime = workspaceRuntimeFromState(state, controller.workspaceId);
  const batchQueueMode = !!(controller.batchSources?.length || controller.listRows);
  const perRow = controller.perRow ?? 1;
  if (!batchQueueMode && runtime.jobsTotal === 0) {
    stopLoopRun(controller.workspaceId);
    return;
  }

  while (!controller.stopped && controller.launchedJobs < controller.totalJobs) {
    const latestState = useStudioStore.getState();
    const latestRuntime = workspaceRuntimeFromState(latestState, controller.workspaceId);
    if ((!batchQueueMode && latestRuntime.jobsTotal === 0) || latestRuntime.runningJobs.length >= controller.maxConcurrent) break;
    const batchIndex = controller.launchedJobs;
    controller.launchedJobs += 1;
    // 批处理按源图编号留格，下一波不能抹掉此前失败的源图。
    const previewSlotIndex = batchQueueMode ? batchIndex : takeFreeRunSlot(controller);
    if (!batchQueueMode) clearRunSlotFailure(controller.workspaceId, previewSlotIndex);
    const payloadSeed = controller.payload.seed ? controller.payload.seed + batchIndex : 0;
    const row = controller.listRows?.[Math.floor(batchIndex / perRow)];
    const batchSource = controller.batchSources?.[batchIndex];
    const batchPayloadSize = batchSource
      && controller.snapshotBase.editSourceMode === "batch"
      && controller.batchAutoAspectResolution
      && controller.batchCapabilityInput
      ? buildReferenceResolutionSizeSelection(
          controller.batchAutoAspectResolution,
          batchSource.width && batchSource.height ? { width: batchSource.width, height: batchSource.height } : null,
          controller.batchCapabilityInput,
          controller.batchCustomAspectRatios ?? [],
        )
      : controller.snapshotBase.size;
    const nextPayload: RuntimeGenerateOptions = {
      ...controller.payload,
      ...(row ? { prompt: row.prompt } : {}),
      seed: payloadSeed,
      size: batchPayloadSize,
      imagePaths: batchSource ? [batchSource.path] : controller.payload.imagePaths,
      sourceImages: batchSource ? [batchSource] : controller.payload.sourceImages,
    };
    void launchOneJob(controller.mode, nextPayload, {
      ...controller.snapshotBase,
      size: batchPayloadSize,
      batchIndex,
      previewSlotIndex,
      sources: batchSource ? [batchSource as SourceImage] : controller.snapshotBase.sources,
      promptListIndex: row?.index,
      batchProcessLink: batchSource
        ? {
            sourcePath: batchSource.path,
            outputDir: controller.batchOutputDir || "",
            outputNamePrefix: controller.batchOutputPrefix ?? "processed-",
          }
        : undefined,
    }, {
      onSettled: (status) => {
        controller.busySlots.delete(previewSlotIndex);
        const current = loopRunControllers.get(controller.workspaceId);
        if (!current || current !== controller) return;
        if (row) {
          const id = controller.workspaceId;
          const next = controller.listRows?.[Math.floor((batchIndex + 1) / perRow)];
          useStudioStore.setState(state => {
            const list = state.promptLists[id];
            if (!list) return {};
            const failed = status === "error" && !list.failed.includes(row.index)
              ? [...list.failed, row.index] : list.failed;
            const completed = list.completed + Number(next?.index !== row.index);
            return { promptLists: { ...state.promptLists, [id]: { ...list, completed, failed } } };
          });
        }
        if (status === "error" && !batchQueueMode) {
          // 循环出图遇错就不再往下排,剩下的任务跑完就收工。格子数(runSlots)
          // 不动,所以网格不会因为剩下的任务少了而缩小。
          stopLoopRun(controller.workspaceId);
          useStudioStore.setState((state) => {
            const runtime = workspaceRuntimeFromState(state, controller.workspaceId);
            const patch: WorkspacePatch = {
              runningJobs: runtime.runningJobs,
              jobsCompleted: runtime.jobsCompleted,
              jobsTotal: runtime.runningJobs.length > 0 ? runtime.jobsCompleted + runtime.runningJobs.length : 0,
            };
            return {
              workspaces: patchWorkspaceRuntime(state.workspaces, controller.workspaceId, patch),
              ...(state.activeWorkspaceId === controller.workspaceId ? activeRuntimePatch(patch) : {}),
            } as Partial<StudioState>;
          });
          return;
        }
        const currentState = useStudioStore.getState();
        const currentRuntime = workspaceRuntimeFromState(currentState, controller.workspaceId);
        if (batchQueueMode) {
          if (current.launchedJobs >= current.totalJobs && currentRuntime.runningJobs.length === 0) {
            stopLoopRun(controller.workspaceId);
            const failed = Object.keys(currentState.runSlots[controller.workspaceId]?.failures ?? {}).length;
            if (failed) runQueue.pauseRunQueue(controller.workspaceId);
            currentState.pushToast(
              row ? `逐条出图完成 · 失败 ${currentState.promptLists[controller.workspaceId]?.failed.length ?? 0} 条` :
              `批处理完成 · 已保存 ${current.totalJobs - failed} 张${failed ? ` · 失败 ${failed} 张` : ""}`,
              failed ? "warn" : "success",
              6000,
            );
            return;
          }
        } else if (currentRuntime.jobsTotal === 0) {
          stopLoopRun(controller.workspaceId);
          return;
        }
        launchQueuedLoopJobs(controller);
      },
    });
  }
}

const KEEP_LOGS_KEY = "gptcodex.keepLogs";
const CLEANUP_PREVIEW_CACHE_ON_EXIT_KEY = "gptcodex.cleanupPreviewCacheOnExit";
const AUTO_RETRY_ENABLED_KEY = "gptcodex.autoRetryEnabled";
const AUTO_RETRY_COUNT_KEY = "gptcodex.autoRetryCount";
const PROTECT_STREAM_PREVIEW_KEY = "gptcodex.protectStreamPreview";
const INITIAL_HISTORY_LOAD = 18;
const HISTORY_IMPORT_NOTICE = "正在把旧版的历史记录迁移到本地数据库，第一次启动会慢一些…";
const HISTORY_MEDIA_HYDRATE_CONCURRENCY = 4;

let deferredHistoryLoadPromise: Promise<void> | null = null;

function readKeepLogs(): boolean {
  try {
    return localStorage.getItem(KEEP_LOGS_KEY) === "1";
  } catch {
    return false;
  }
}

function writeKeepLogs(value: boolean): void {
  try {
    if (value) localStorage.setItem(KEEP_LOGS_KEY, "1");
    else localStorage.removeItem(KEEP_LOGS_KEY);
  } catch {
    // localStorage can be unavailable in tests/previews.
  }
}

function readCleanupPreviewCacheOnExit(): boolean {
  try {
    return localStorage.getItem(CLEANUP_PREVIEW_CACHE_ON_EXIT_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCleanupPreviewCacheOnExit(value: boolean): void {
  try {
    if (value) localStorage.setItem(CLEANUP_PREVIEW_CACHE_ON_EXIT_KEY, "1");
    else localStorage.removeItem(CLEANUP_PREVIEW_CACHE_ON_EXIT_KEY);
  } catch {
    // localStorage can be unavailable in tests/previews.
  }
}

function readProtectStreamPreview(): boolean {
  try {
    return localStorage.getItem(PROTECT_STREAM_PREVIEW_KEY) !== "0";
  } catch {
    return true;
  }
}

function readAutoRetryEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_RETRY_ENABLED_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeAutoRetryEnabled(value: boolean): void {
  try {
    if (value) localStorage.removeItem(AUTO_RETRY_ENABLED_KEY);
    else localStorage.setItem(AUTO_RETRY_ENABLED_KEY, "0");
  } catch {
    // localStorage can be unavailable in tests/previews.
  }
}

function readAutoRetryCount(): number {
  try {
    return normalizeAutoRetryCount(localStorage.getItem(AUTO_RETRY_COUNT_KEY));
  } catch {
    return DEFAULT_AUTO_RETRY_COUNT;
  }
}

function writeAutoRetryCount(value: number): void {
  try {
    localStorage.setItem(AUTO_RETRY_COUNT_KEY, String(normalizeAutoRetryCount(value)));
  } catch {
    // localStorage can be unavailable in tests/previews.
  }
}

function writeProtectStreamPreview(value: boolean): void {
  try {
    if (value) localStorage.removeItem(PROTECT_STREAM_PREVIEW_KEY);
    else localStorage.setItem(PROTECT_STREAM_PREVIEW_KEY, "0");
  } catch {
    // localStorage can be unavailable in tests/previews.
  }
}

function normalizeBackgroundValue(value: unknown): BackgroundValue {
  return value === "opaque" || value === "transparent" || value === "auto" ? value : "auto";
}

function normalizeOutputCompressionValue(value: unknown): number {
  if (value === null || value === undefined || value === "") return 100;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 100;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

function normalizeInputFidelityValue(value: unknown): InputFidelityValue {
  return value === "low" || value === "high" || value === "auto" ? value : "auto";
}

function normalizeImageStyleValue(value: unknown): ImageStyleValue {
  return value === "vivid" || value === "natural" || value === "default" ? value : "default";
}

function normalizeUserIdentifierValue(value: unknown): string {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  return Array.from(trimmed).slice(0, 64).join("");
}

function normalizePartialImagesValue(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return 1;
  return Math.max(0, Math.min(3, Math.floor(numeric)));
}

async function writeBase64ToTempFile(b64: string, _name: string): Promise<string> {
  // Backend doesn't currently expose a "write temp file from b64" binding,
  // but reuseAsSource needs a path for edit mode. Workaround: use SaveImageAs
  // with a fixed name into the user config dir would prompt the user. Instead,
  // we re-purpose the savedPath field that comes back with every result — it's
  // already on disk under UserConfigDir/image-studio/images. So callers should
  // use item.savedPath; this helper exists for parity and is currently unused.
  void b64;
  return "";
}

function needsHistoryPreviewHydration(item: HistoryItem): boolean {
  return !!item.savedPath
    && !item.savedPath.startsWith("memory://")
    && !item.previewBlob
    && !item.imageB64;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await task(items[index], index);
    }
  };
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function mergeHistoryMediaRef(current: HistoryItem | null, nextById: Map<string, HistoryItem>): HistoryItem | null {
  if (!current) return current;
  const next = nextById.get(current.id);
  return next ? withMediaAssetRef(current, next) : current;
}

function batchSavePromptRequestFromState(state: StudioState, workspaceId: string): SavePromptRequest | null {
  const workspace = state.workspaces.find((entry) => entry.id === workspaceId);
  const items = historyItemsByIds(state.history, workspace?.batchResultIds ?? []).sort((a, b) => {
    const aIndex = typeof a.batchIndex === "number" ? a.batchIndex : Number.MAX_SAFE_INTEGER;
    const bIndex = typeof b.batchIndex === "number" ? b.batchIndex : Number.MAX_SAFE_INTEGER;
    if (aIndex !== bIndex) return aIndex - bIndex;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id.localeCompare(b.id);
  });
  if (items.length === 0) return null;
  return {
    kind: "batch",
    items,
    workspaceId,
  };
}

function maybeEnqueueBatchSavePrompt(
  store: typeof useStudioStore,
  workspaceId: string,
  completedNow: number,
  totalNow: number,
): void {
  if (totalNow <= 1 || completedNow !== totalNow) return;
  const batchRequest = batchSavePromptRequestFromState(store.getState(), workspaceId);
  if (batchRequest) {
    store.getState().enqueueSavePrompt(batchRequest);
  }
}

async function hydrateHistoryPreviewRefs(items: HistoryItem[]): Promise<HistoryItem[]> {
  return mapWithConcurrency(items, HISTORY_MEDIA_HYDRATE_CONCURRENCY, async (item) => {
    if (!needsHistoryPreviewHydration(item)) return item;
    try {
      const ref = item.thumbPath
        ? await RegisterMediaAsset(item.savedPath!, item.thumbPath)
        : await RegisterImportedImageAsset(item.savedPath!);
      return withMediaAssetRef(item, ref);
    } catch {
      return item;
    }
  });
}

async function backfillHistoryPreviewRefs(items: HistoryItem[]): Promise<void> {
  const hydrated = await hydrateHistoryPreviewRefs(items);
  const changed = hydrated.filter((item, index) => item !== items[index]);
  if (changed.length === 0) return;
  const changedById = new Map(changed.map((item) => [item.id, item]));
  useStudioStore.setState((state) => ({
    history: state.history.map((item) => changedById.get(item.id) ?? item),
    batchResults: state.batchResults.map((item) => {
      const next = changedById.get(item.id);
      return next ? withMediaAssetRef(item, next) : item;
    }),
    currentImage: mergeHistoryMediaRef(state.currentImage, changedById),
    compareB: mergeHistoryMediaRef(state.compareB, changedById),
    resultDetail: mergeHistoryMediaRef(state.resultDetail, changedById),
  }));
  await persistHistoryItems(changed).catch(() => undefined);
}

const mediaActions = createMediaActions({
  getState: () => useStudioStore.getState(),
  setState: (patch) => {
    if (typeof patch === "function") {
      useStudioStore.setState((state) => patch(state));
      return;
    }
    useStudioStore.setState(patch);
  },
});

const profileActions = createProfileActions({
  getState: () => useStudioStore.getState(),
  setState: (patch) => {
    if (typeof patch === "function") {
      useStudioStore.setState((state) => patch(state));
      return;
    }
    useStudioStore.setState(patch);
  },
});

const workspaceActions = createWorkspaceActions({
  getState: () => useStudioStore.getState(),
  setState: (patch) => {
    if (typeof patch === "function") {
      useStudioStore.setState((state) => patch(state));
      return;
    }
    useStudioStore.setState(patch);
  },
});

const imageActions = createImageActions({
  getState: () => useStudioStore.getState(),
  setState: (patch) => {
    if (typeof patch === "function") {
      useStudioStore.setState((state) => patch(state));
      return;
    }
    useStudioStore.setState(patch);
  },
});

const appUpdateActions = createAppUpdateActions(
  {
    getState: () => useStudioStore.getState(),
    setState: (patch) => {
      if (typeof patch === "function") {
        useStudioStore.setState((state) => patch(state));
        return;
      }
      useStudioStore.setState(patch);
    },
  },
  {
    checkForAppUpdate: CheckForAppUpdate,
    checkForAppUpdateManually: CheckForAppUpdateManually,
    startAppUpdate: StartAppUpdate,
    cancelAppUpdate: CancelAppUpdate,
    getAppUpdateStatus: GetAppUpdateStatus,
    installAppUpdate: InstallAppUpdate,
    consumeAppUpdateOutcome: ConsumeAppUpdateOutcome,
    onAppUpdateStatus: OnAppUpdateStatus,
  },
);

const configBackupActions = createConfigBackupActions(
  {
    getState: () => useStudioStore.getState(),
    setState: (patch) => {
      if (typeof patch === "function") {
        useStudioStore.setState((state) => patch(state));
        return;
      }
      useStudioStore.setState(patch);
    },
  },
  {
    getInfo: GetConfigBackupInfo,
    write: WriteConfigBackup,
    readOwn: ReadOwnConfigBackup,
    pick: PickConfigBackup,
    usePicked: UsePickedConfigBackup,
    chooseFile: ChooseConfigBackupFile,
    confirm: (message) => window.confirm(message),
    reload: () => window.location.reload(),
    appVersion,
  },
);

const moduleStore = {
  getState: () => useStudioStore.getState(),
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => {
    if (typeof patch === "function") {
      useStudioStore.setState((state) => patch(state));
      return;
    }
    useStudioStore.setState(patch);
  },
};
const compareActions = createCompareActions(moduleStore);
const workflowActions = createWorkflowActions(moduleStore);
const outpaintActions = createOutpaintActions(moduleStore);
const editInputActions = createEditInputActions(moduleStore);
const runQueue = createRunQueueModule(moduleStore);

export const useStudioStore = create<StudioState>((set, get) => ({
  ...initialCompareState(),
  ...initialWorkflowState(),
  ...initialOutpaintState(),
  ...initialRunQueueState(),
  apiKey: "",
  mode: "generate",
  prompt: "",
  negativePrompt: "",
  size: "1024x1024",
  quality: "medium",
  outputFormat: "png",
  frameCount: DEFAULT_GIF_FRAME_COUNT,
  frameDurationMs: DEFAULT_GIF_FRAME_DURATION_MS,
  seed: 0,
  background: "auto",
  outputCompression: 100,
  inputFidelity: "auto",
  imageStyle: "default",
  moderation: "low",
  userIdentifier: "",
  partialImages: 1,
  protectStreamPreview: true,
  autoRetryEnabled: true,
  autoRetryCount: DEFAULT_AUTO_RETRY_COUNT,
  kernelRuntimeMode: "auto",
  baseURL: "",
  textModelID: "",
  imageModelID: "",
  reasoningEffort: "xhigh",
  provider: "openai",
  proxyMode: "system",
  proxyURL: "",
  apiMode: "responses",
  responsesTransport: "sse",
  requestPolicy: "openai",
  imagesNewAPICompat: false,
  noPromptRevision: true,
  profiles: [],
  activeProfileId: "",
  aiProfileId: "",
  sources: [],
  referenceBoardBusy: false,

  runningJobs: [],
  jobsTotal: 0,
  jobsCompleted: 0,
  progress: null,
  streamPreview: null,
  streamPreviews: {},
  lastLogLine: "",
  errorMessage: null,
  errorCanRetry: false,
  errorRawPath: null,
  isRunning: false,
  lastPayload: null,
  runningJobMeta: {},
  runSlots: {},
  promptLists: {},
  batchRetry: {},

  currentImage: null,
  history: [],
  historyHasMore: false,
  historyLoading: false,
  historyCursor: null,
  batchResults: [],
  resultGridOpen: false,
  historyRailCollapsed: false,
  historyTimelineOpen: false,
  upstreamStatsOpen: false,

  tool: "pan",
  brushSize: 30,
  brushMode: "paint",
  annotationKind: "rect",
  annotationColor: "#ff4d4d",
  selectedAnnotationId: null,
  maskDataURL: null,
  maskTargetPath: null,
  maskVisible: true,
  maskOpacity: 0.45,
  strokes: [],
  annotations: [],
  undoStack: [],
  redoStack: [],

  compareB: null,
  compareSplit: 0.5,

  toasts: [],
  recentDurations: [],
  viewZoom: 1,
  canvasViewResetTick: 0,
  fullscreen: false,
  starPromptOpen: false,
  starPromptSource: "auto",
  savePromptRequest: null,
  savePromptQueue: [],
  savePromptSuppressed: readSavePromptSuppressed(),
  embedImageParams: readEmbedImageParams(),
  keepLogs: readKeepLogs(),
  cleanupPreviewCacheOnExit: readCleanupPreviewCacheOnExit(),
  completionSound: readCompletionSoundConfig(),
  completionNotification: readCompletionNotificationConfig(),
  completionNotificationPermission: readSystemNotificationPermission(),
  ignoredReleaseTag: readIgnoredReleaseTag(),
  appUpdate: null,
  appUpdateModalOpen: false,
  appUpdateStatus: { ...IDLE_APP_UPDATE_STATUS },
  appUpdateChecking: false,
  appUpdatePreparing: false,
  autoCheckAppUpdates: readAutoCheckAppUpdates(),
  configBackup: { ...INITIAL_CONFIG_BACKUP_STATE },
  autoBackupConfig: readAutoBackupConfig(),
  promptHistory: [],
  promptTemplates: [],
  batchCount: 1,
  editSourceMode: "manual",
  editAutoAspectResolution: "",
  batchProcess: defaultBatchProcessConfig(),
  loopGeneration: defaultLoopGenerationConfig(),
  presets: [],
  customAspectRatios: [],
  theme: "system",
  fontScale: 1,
  customAspectRatioModalOpen: false,
  openCustomAspectRatioModal: () => set({ customAspectRatioModalOpen: true }),
  closeCustomAspectRatioModal: () => set({ customAspectRatioModalOpen: false }),
  addCustomAspectRatio: (width, height) => {
    const nextRatio = makeCustomAspectRatio(width, height);
    if (!nextRatio) {
      get().pushToast("请输入有效的宽高比例", "warn");
      return false;
    }
    if (isBuiltInAspectRatio(nextRatio.width, nextRatio.height)) {
      get().pushToast("这个比例已经内置了", "warn");
      return false;
    }
    const existing = get().customAspectRatios;
    if (existing.some((item) => item.id === nextRatio.id)) {
      get().pushToast(`比例 ${nextRatio.label} 已存在`, "warn");
      return false;
    }
    if (existing.length >= MAX_CUSTOM_ASPECT_RATIOS) {
      get().pushToast(`最多保存 ${MAX_CUSTOM_ASPECT_RATIOS} 个自定义比例`, "warn");
      return false;
    }
    const next = [...existing, nextRatio];
    persistCustomAspectRatios(next);
    set({ customAspectRatios: next });
    get().pushToast(`已添加比例 ${nextRatio.label}`, "success");
    return true;
  },
  deleteCustomAspectRatio: (id) => {
    const state = get();
    const removed = state.customAspectRatios.find((item) => item.id === id);
    if (!removed) return;
    const next = state.customAspectRatios.filter((item) => item.id !== id);
    persistCustomAspectRatios(next);
    const patch: Partial<StudioState> = { customAspectRatios: next };
    if (deriveAspectPreset(state.size, state.customAspectRatios) === buildCustomAspectValue(id)) {
      const resolution = deriveResolutionPreset(state.size);
      patch.size = buildAspectSizeSelection(
        "1:1",
        resolution === "auto" ? "1k" : resolution,
        {
          apiMode: state.apiMode,
          requestPolicy: state.requestPolicy,
          imageModelID: state.imageModelID,
        },
        next,
      );
    }
    set(patch);
    get().pushToast(`已删除比例 ${removed.label}`, "success");
  },
  customSizeModalOpen: false,
  openCustomSizeModal: () => set({ customSizeModalOpen: true }),
  closeCustomSizeModal: () => set({ customSizeModalOpen: false }),
  applyCustomSize: (width, height) => {
    const state = get();
    if (!supportsPreciseSizeControl({
      apiMode: state.apiMode,
      requestPolicy: state.requestPolicy,
      imageModelID: state.imageModelID,
    })) {
      state.pushToast("当前模型链路不支持精确尺寸自定义", "warn");
      return false;
    }
    const nextSize = buildExactSizeValue(width, height);
    if (!nextSize) {
      state.pushToast("请输入 64 到 3840 之间的整数尺寸，并满足最长边 3840、宽高比不超过 3:1、总像素不超过 8294400", "warn");
      return false;
    }
    set({ size: nextSize, customSizeModalOpen: false });
    get().pushToast(`已应用精确尺寸 ${formatSizeValue(nextSize)}`, "success");
    return true;
  },
  settingsOpen: false,
  openSettings: () => set({ settingsOpen: true, upstreamModalOpen: false }),
  closeSettings: () => set({ settingsOpen: false }),
  isTestingKey: false,
  rawErrorView: null,
  showRawError: (view) => set({ rawErrorView: view }),
  closeRawError: () => set({ rawErrorView: null }),
  isOptimizingPrompt: false,
  isInferringPrompt: false,
  isTranslatingPrompt: false,
  promptTranslation: null,
  promptBeforeClear: null,
  upstreamModalOpen: false,
  upstreamReturnTarget: "app",
  openUpstreamConfig: (returnTarget = "app") => set({
    upstreamModalOpen: true,
    upstreamReturnTarget: returnTarget,
    settingsOpen: false,
  }),
  closeUpstreamConfig: () => {
    const { upstreamReturnTarget } = get();
    set({
      upstreamModalOpen: false,
      settingsOpen: upstreamReturnTarget === "settings",
      upstreamReturnTarget: "app",
    });
  },
  openStarPrompt: () => {
    if (isMac) return;
    set({ starPromptOpen: true, starPromptSource: "manual" });
  },
  dismissStarPrompt: () => {
    set({ starPromptOpen: false });
    try { localStorage.setItem("gptcodex.starPrompted", "1"); } catch {}
  },
  enqueueSavePrompt: (request) => {
    if (get().savePromptSuppressed) return;
    const normalized = normalizeSavePromptRequest(request);
    if (!normalized) return;
    const hydrated = normalized.kind === "batch"
      ? {
          ...normalized,
          items: historyItemsByIds(normalized.items, normalized.items.map((item) => item.id)),
        }
      : normalized;
    if (hydrated.kind === "batch" && hydrated.items.length === 0) return;
    set((state) => {
      if (!state.savePromptRequest) return { savePromptRequest: hydrated };
      return { savePromptQueue: [...state.savePromptQueue, hydrated].slice(-12) };
    });
  },
  closeSavePrompt: () => {
    set((state) => {
      const [next, ...rest] = state.savePromptQueue;
      return {
        savePromptRequest: next ?? null,
        savePromptQueue: rest,
      };
    });
  },
  setSavePromptSuppressed: (value) => {
    writeSavePromptSuppressed(value);
    set(value ? { savePromptSuppressed: true, savePromptRequest: null, savePromptQueue: [] } : { savePromptSuppressed: false });
  },
  setEmbedImageParams: (value) => {
    writeEmbedImageParams(value);
    set({ embedImageParams: value });
  },
  setKeepLogs: async (value) => {
    writeKeepLogs(value);
    set({ keepLogs: value });
    await SetKeepLogsEnabled(value).catch(() => undefined);
  },
  setCleanupPreviewCacheOnExit: async (value) => {
    writeCleanupPreviewCacheOnExit(value);
    set({ cleanupPreviewCacheOnExit: value });
    await SetCleanupPreviewCacheOnExitEnabled(value).catch(() => undefined);
  },
  ignoreAppUpdate: (releaseTag) => {
    const trimmed = releaseTag.trim();
    writeIgnoredReleaseTag(trimmed);
    set((state) => ({
      ignoredReleaseTag: trimmed,
      appUpdate: state.appUpdate?.releaseTag === trimmed ? null : state.appUpdate,
      appUpdateModalOpen: false,
    }));
  },
  dismissAppUpdateModal: () => {
    set({ appUpdateModalOpen: false });
  },
  checkForAppUpdatesManually: async () => {
    await appUpdateActions.checkForAppUpdates("manual");
  },
  openAppUpdateModal: () => appUpdateActions.openAppUpdateModal(),
  startAppUpdate: () => appUpdateActions.startAppUpdate(),
  cancelAppUpdate: () => appUpdateActions.cancelAppUpdate(),
  installAppUpdate: () => appUpdateActions.installAppUpdate(),
  setAutoCheckAppUpdates: (value) => {
    writeAutoCheckAppUpdates(value);
    set({ autoCheckAppUpdates: value });
  },
  backupConfigNow: () => configBackupActions.backupConfigNow(),
  restoreConfigBackup: () => configBackupActions.restoreConfigBackup(),
  setAutoBackupConfig: (value) => configBackupActions.setAutoBackupConfig(value),
  setCompletionSoundEnabled: (value) => {
    const next = normalizeCompletionSoundConfig({ ...get().completionSound, enabled: value });
    persistCompletionSoundConfig(next);
    set({ completionSound: next });
  },
  setCompletionSoundMode: (value) => {
    const next = normalizeCompletionSoundConfig({ ...get().completionSound, mode: value });
    persistCompletionSoundConfig(next);
    set({ completionSound: next });
  },
  setCompletionSoundCustom: (input) => {
    const next = normalizeCompletionSoundConfig({
      ...get().completionSound,
      mode: "custom",
      customName: input.name,
      customDataURL: input.dataURL,
    });
    persistCompletionSoundConfig(next);
    set({ completionSound: next });
  },
  resetCompletionSoundCustom: () => {
    const next = normalizeCompletionSoundConfig({
      ...get().completionSound,
      mode: "default",
      customName: "",
      customDataURL: "",
    });
    persistCompletionSoundConfig(next);
    set({ completionSound: next });
  },
  previewCompletionSound: async () => {
    await playCompletionSound(get().completionSound, { force: true });
  },
  setCompletionNotificationEnabled: async (value) => {
    if (!value) {
      const next = normalizeCompletionNotificationConfig({ ...get().completionNotification, enabled: false });
      persistCompletionNotificationConfig(next);
      const permission = readSystemNotificationPermission();
      set({
        completionNotification: next,
        completionNotificationPermission: permission,
      });
      return permission;
    }
    const permission = await requestSystemNotificationPermission();
    set({ completionNotificationPermission: permission });
    if (permission !== "granted") return permission;
    const next = normalizeCompletionNotificationConfig({ ...get().completionNotification, enabled: true });
    persistCompletionNotificationConfig(next);
    set({ completionNotification: next });
    return permission;
  },
  requestCompletionNotificationPermission: async () => {
    const permission = await requestSystemNotificationPermission();
    set({ completionNotificationPermission: permission });
    return permission;
  },
  workspaces: [],
  activeWorkspaceId: "",
  selectedPresetId: null,
  styleTag: "",

  setField: (key, value) => {
    // 上游字段(apiKey / baseURL / textModelID / imageModelID / apiMode)是
    // active profile 的派生镜像,直接 set 顶层不持久化,改完下次启动就丢。
    // 这些字段必须走 updateProfile / setActiveProfile 这两个 action。开发期
    // 抓一下,生产期还是 set 一下顶层让 UI 不爆炸。
    if (key === "apiMode" || key === "baseURL" || key === "apiKey" ||
        key === "textModelID" || key === "imageModelID" || key === "reasoningEffort") {
      if (typeof console !== "undefined") {
        console.warn(`setField("${String(key)}", ...) 不写持久化;改这个字段请用 updateProfile / setActiveProfile`);
      }
      set({ [key]: value } as any);
      return;
    }
    // 其他全局偏好字段
    const normalizedValue = key === "frameCount"
      ? normalizeGIFFrameCount(value)
      : key === "frameDurationMs"
        ? normalizeGIFFrameDurationMs(value)
      : key === "batchCount"
      ? normalizeBatchCount(value)
      : key === "batchProcess"
        ? normalizeBatchProcessConfig(value)
      : key === "editAutoAspectResolution"
        ? normalizeAutoAspectResolutionPreset(value)
      : key === "background"
        ? normalizeBackgroundValue(value)
        : key === "outputCompression"
          ? normalizeOutputCompressionValue(value)
          : key === "inputFidelity"
            ? normalizeInputFidelityValue(value)
            : key === "imageStyle"
              ? normalizeImageStyleValue(value)
              : key === "userIdentifier"
                ? normalizeUserIdentifierValue(value)
                  : key === "partialImages"
                    ? normalizePartialImagesValue(value)
                    : key === "protectStreamPreview"
                      ? value !== false
                    : key === "autoRetryEnabled"
                      ? value !== false
                      : key === "autoRetryCount"
                        ? normalizeAutoRetryCount(value)
      : key === "loopGeneration"
        ? normalizeLoopGenerationConfig(value)
        : value;
    const previousCurrentImageId = key === "currentImage" ? get().currentImage?.id ?? null : null;
    set({ [key]: normalizedValue } as any);
    if (key === "currentImage") {
      const item = normalizedValue as HistoryItem | null;
      const currentImageChanged = previousCurrentImageId !== (item?.id ?? null);
      const workspace = get().workspaces.find((w) => w.id === get().activeWorkspaceId);
      set({
        compareB: null,
        resultGridOpen: false,
        ...(currentImageChanged ? {
          maskDataURL: null,
          maskTargetPath: null,
          strokes: [],
          annotations: [],
          selectedAnnotationId: null,
          undoStack: [],
          redoStack: [],
        } : {}),
        workspaces: patchWorkspaceRuntime(get().workspaces, get().activeWorkspaceId, {
          currentImageId: currentImageIdForWorkspaceSnapshot(item, get().streamPreview, get().streamPreviews, workspace?.currentImageId ?? null),
          resultGridOpen: false,
        }),
      });
    } else if (key === "batchCount") {
      const value = normalizedValue as number;
      set({
        workspaces: get().workspaces.map((w) => (
          w.id === get().activeWorkspaceId ? { ...w, batchCount: value } : w
        )),
      });
    } else if (key === "selectedPresetId") {
      set({
        workspaces: patchWorkspaceRuntime(get().workspaces, get().activeWorkspaceId, {
          selectedPresetId: normalizedValue as string | null,
        }),
      });
    } else if (key === "mode") {
      const value = normalizedValue as Mode;
      if (value === "edit" && get().sources.length === 0 && get().currentImage?.savedPath && get().size !== "auto") {
        set({ size: "auto" });
      }
    } else if (key === "loopGeneration") {
      const value = normalizedValue as LoopGenerationConfig;
      set({
        workspaces: get().workspaces.map((w) => (
          w.id === get().activeWorkspaceId ? { ...w, loopGeneration: value } : w
        )),
      });
    } else if (key === "editSourceMode") {
      const value = normalizedValue as EditSourceMode;
      set({
        workspaces: get().workspaces.map((w) => (
          w.id === get().activeWorkspaceId ? { ...w, editSourceMode: value } : w
        )),
      });
    } else if (key === "editAutoAspectResolution") {
      set({
        workspaces: patchWorkspaceRuntime(get().workspaces, get().activeWorkspaceId, {
          editAutoAspectResolution: normalizedValue as StudioState["editAutoAspectResolution"],
        }),
      });
    } else if (key === "batchProcess") {
      const value = normalizedValue as StudioState["batchProcess"];
      set({
        workspaces: get().workspaces.map((w) => (
          w.id === get().activeWorkspaceId ? { ...w, batchProcess: value } : w
        )),
      });
    } else if (key === "errorMessage") {
      set({ workspaces: patchWorkspaceRuntime(get().workspaces, get().activeWorkspaceId, { errorMessage: value as string | null }) });
    } else if (key === "errorCanRetry") {
      set({ workspaces: patchWorkspaceRuntime(get().workspaces, get().activeWorkspaceId, { errorCanRetry: value as boolean }) });
    } else if (key === "errorRawPath") {
      set({ workspaces: patchWorkspaceRuntime(get().workspaces, get().activeWorkspaceId, { errorRawPath: value as string | null }) });
    } else if (key === "lastPayload") {
      set({ workspaces: patchWorkspaceRuntime(get().workspaces, get().activeWorkspaceId, { lastPayload: value as GenerateOptionsLike | null }) });
    }
    if (key === "kernelRuntimeMode") {
      try { localStorage.setItem("gptcodex.kernelRuntimeMode", String(value)); } catch {}
      setKernelRuntimeMode(value as KernelRuntimeMode);
    } else if (key === "outputFormat") {
      try { localStorage.setItem("gptcodex.outputFormat", String(value)); } catch {}
    } else if (key === "background") {
      try { localStorage.setItem("gptcodex.background", String(value)); } catch {}
    } else if (key === "outputCompression") {
      try { localStorage.setItem("gptcodex.outputCompression", String(value)); } catch {}
    } else if (key === "inputFidelity") {
      try { localStorage.setItem("gptcodex.inputFidelity", String(value)); } catch {}
    } else if (key === "imageStyle") {
      try { localStorage.setItem("gptcodex.imageStyle", String(value)); } catch {}
    } else if (key === "moderation") {
      try { localStorage.setItem("gptcodex.moderation", String(value)); } catch {}
    } else if (key === "userIdentifier") {
      try { localStorage.setItem("gptcodex.userIdentifier", String(value)); } catch {}
    } else if (key === "partialImages") {
      try { localStorage.setItem("gptcodex.partialImages", String(value)); } catch {}
    } else if (key === "protectStreamPreview") {
      writeProtectStreamPreview(value !== false);
    } else if (key === "autoRetryEnabled") {
      writeAutoRetryEnabled(value !== false);
    } else if (key === "autoRetryCount") {
      writeAutoRetryCount(Number(value));
    }
  },
  setFullscreen: async (value) => {
    const next = !!value;
    set({ fullscreen: next });
    dispatchFullscreenResize();
    try {
      await setNativeFullscreen(next);
    } catch (error: any) {
      const platform = readRuntimePlatformState();
      const message = platform.isAndroid
        ? `Android 原生全屏切换失败:${error?.message ?? error}`
        : `原生全屏切换失败:${error?.message ?? error}`;
      get().pushToast(message, "error", 6000);
    } finally {
      dispatchFullscreenResize();
    }
  },
  toggleFullscreen: async () => {
    await get().setFullscreen(!get().fullscreen);
  },

  setAPIKey: async (v) => {
    const trimmed = v.trim();
    const activeId = get().activeProfileId;
    if (!activeId) {
      // 没有 active profile,设 key 没意义;留个 warning 方便排查。
      if (typeof console !== "undefined") console.warn("setAPIKey: 没有 active profile,丢弃");
      return;
    }
    // 顶层镜像立即更新,UI 立即响应;keyring 写入异步
    set({ apiKey: trimmed });
    await SetStoredAPIKey(keyringUserFor(activeId), trimmed);
  },

  createProfile: async (input) => profileActions.createProfile(input),
  updateProfile: async (id, patch) => profileActions.updateProfile(id, patch),
  deleteProfile: async (id) => profileActions.deleteProfile(id),
  duplicateProfile: async (id) => profileActions.duplicateProfile(id),
  setActiveProfile: async (id) => profileActions.setActiveProfile(id),
  setAIProfile: async (id) => profileActions.setAIProfile(id),

  clearError: () => {
    const wsId = get().activeWorkspaceId;
    set({
      errorMessage: null,
      errorCanRetry: false,
      errorRawPath: null,
      workspaces: patchWorkspaceRuntime(get().workspaces, wsId, {
        errorMessage: null,
        errorCanRetry: false,
        errorRawPath: null,
      }),
    });
  },

  selectSourceImage: async () => imageActions.selectSourceImage(),
  chooseBatchInputDir: async () => imageActions.chooseBatchInputDir(),
  chooseBatchInputFiles: async () => imageActions.chooseBatchInputFiles(),
  refreshBatchInputDir: async () => imageActions.refreshBatchInputDir(),
  removeSource: (index) => imageActions.removeSource(index),
  clearSources: () => imageActions.clearSources(),
  reorderSources: (from, to) => imageActions.reorderSources(from, to),
  setSourceRole: (index, role) => editInputActions.setSourceRole(index, role),
  buildReferenceBoard: async () => editInputActions.buildReferenceBoard(),

  // 出图。读输入一律走 input（默认从输入框拍一份；队列里的项目轮到时传它
  // 入队那一刻的快照），运行状态照旧实时从 get() 读。
  submit: async (options = {}) => {
    const live = get();
    // 换渠道重试：这一次把请求原样发给指定的那个渠道（当前选中的渠道不变，也不走备用
    // 上游）。一次性的，这里取走就清掉；队列里的项目按自己的快照发，不接这个。
    const retryTarget = options.input ? null : takeRetryProfileTarget();
    if (live.isRunning) return;
    const list = options.input ? undefined : live.promptLists[live.activeWorkspaceId];
    const capturedInput = options.input ?? captureSubmitInput(live);
    let listPlan: ReturnType<typeof planPromptList> | undefined;
    if (list) {
      try {
        listPlan = planPromptList(capturedInput, list, !!options.retryPromptList);
        capturedInput.prompt = listPlan.rows[0].prompt;
      } catch (error) {
        set({ errorMessage: (error as Error).message, errorCanRetry: false, errorRawPath: null });
        return;
      }
    }
    // 「重试失败的 N 张」：只把这几张源图交给批处理，别的设置照当前的。
    const captured = options.batchSources?.length
      ? { ...capturedInput, batchProcess: { ...capturedInput.batchProcess, discoveredSources: options.batchSources } }
      : capturedInput;
    // 换渠道重试只发给指定的那一个渠道，这一次不走对比（张数、花费也按一个渠道算）。
    const input = retryTarget && captured.compareEnabled ? { ...captured, compareEnabled: false } : captured;
    const retryProfile = retryTarget?.profile ?? null;
    const runApiKey = retryTarget ? retryTarget.apiKey : input.apiKey;
    const runBaseURL = retryProfile ? retryProfile.baseURL : input.baseURL;
    if (!runApiKey.trim()) {
      set({ errorMessage: "请填写 API Key", errorCanRetry: false, errorRawPath: null });
      return;
    }
    if (!input.prompt.trim()) {
      set({ errorMessage: "请填写提示词", errorCanRetry: false, errorRawPath: null });
      return;
    }
    if (!runBaseURL.trim()) {
      set({ errorMessage: "请在右侧工作栏顶部的「上游配置」中填入你的中转站地址(必须兼容 OpenAI Responses API + image_generation 工具)", errorCanRetry: false, errorRawPath: null });
      return;
    }
    const cleanedBaseURL = cleanBaseURL(runBaseURL);
    const batchCount = normalizeBatchCount(input.batchCount);
    const batchProcess = normalizeBatchProcessConfig(input.batchProcess);
    const loopGeneration = normalizeLoopGenerationConfig(input.loopGeneration);
    const batchConflict = batchConflictReason(input);
    if (batchConflict) {
      set({ errorMessage: batchConflict, errorCanRetry: false, errorRawPath: null });
      return;
    }
    const batchProcessEnabled = batchProcessEnabledFor(input);
    const loopEnabled = loopEnabledFor(input);
    const hasMaskDraft = !!input.maskDataURL || input.strokes.some((stroke) => !stroke.erase);
    // 对比出图：同一个提示词发给勾选的几个渠道，每个渠道出 comparePer 张，不走备用上游。
    const compareTargets = input.compareEnabled ? await loadCompareTargets(input) : null;
    if (compareTargets) {
      const reason = compareBlockReason({ targets: compareTargets, loopEnabled, batchProcessEnabled, hasMask: hasMaskDraft });
      if (reason) {
        set({ errorMessage: reason, errorCanRetry: false, errorRawPath: null });
        return;
      }
    }
    // 提示词变量 {A|B|C}：展开成几条提示词，每条各出 batchCount 张。超限或者
    // 和成倍出图的几个功能撞上就不发，用 toast 说明（输入框里的字没问题，
    // 不该把它当成参数填错那样的错误条）。
    const variantPlan = parsePromptVariants(input.prompt);
    let variants: PromptVariant[] | null = null;
    if (variantPlan.hasVariants) {
      const blocked = promptVariantLimitReason(variantPlan, batchCount)
        ?? promptVariantConflictReason({
          compare: !!compareTargets,
          loop: loopEnabled,
          batchProcess: batchProcessEnabled,
        });
      if (blocked) {
        live.pushToast(blocked, "warn", 8000);
        return;
      }
      variants = expandPromptVariants(input.prompt, variantPlan);
    }
    const comparePer = comparePerProfile(batchCount);
    // 对比出图的张数按真正发得出去的渠道算（Key 在上面读过了），其余都和
    // 界面上显示的张数走同一套算法。
    const requestedJobCount = listPlan ? listPlan.rows.length * batchCount : compareTargets
      ? compareTargets.length * comparePer
      : plannedRunImageCount(input);
    const requestedConcurrency = listPlan ? 1 : compareTargets
      ? requestedJobCount
      : loopEnabled
        ? Math.min(requestedJobCount, normalizeLoopGenerationConcurrency(loopGeneration.concurrency))
        : batchProcessEnabled
          ? Math.min(requestedJobCount, normalizeBatchProcessConcurrency(batchProcess.concurrency))
          : requestedJobCount;
    const runtimePlatform = readRuntimePlatformState();
    if (loopEnabled && loopGeneration.autoSave && !loopGeneration.autoSaveDir.trim()) {
      set({ errorMessage: "请先为循环出图配置自动另存为路径", errorCanRetry: false, errorRawPath: null });
      return;
    }
    if (batchProcessEnabled && runtimePlatform.isAndroid) {
      set({ errorMessage: "批处理模式暂仅支持桌面端", errorCanRetry: false, errorRawPath: null });
      return;
    }
    const activeProfile = input.profiles.find((p) => p.id === input.activeProfileId);
    // 这次请求实际用的渠道：换渠道重试时是指定的那个，否则就是当前选中的。
    const runProfile = retryProfile ?? activeProfile;
    const provider = runProfile?.provider ?? input.provider;
    const responsesTransport = runProfile?.responsesTransport ?? input.responsesTransport;
    const runApiMode = retryProfile ? retryProfile.apiMode : input.apiMode;
    // 对比出图时这几项按参与对比的渠道查，和当前渠道无关。
    const requestProfiles = compareTargets
      ? compareTargets.map((target) => target.profile)
      : runProfile ? [runProfile] : [];
    const insecureProfile = requestProfiles.find((profile) => profile.allowInsecureConnection);
    if (insecureProfile && input.kernelRuntimeMode === "remote" && !runtimePlatform.isAndroid) {
      set({
        errorMessage: compareTargets
          ? `生图渠道「${insecureProfile.name}」开了允许不安全连接，这需要桌面本地内核；浏览器/远程内核不能绕过 HTTPS 证书校验。`
          : "允许不安全连接需要桌面本地内核；浏览器/远程内核不能绕过 HTTPS 证书校验。",
        errorCanRetry: false,
        errorRawPath: null,
      });
      return;
    }
    const usesWebSocket = compareTargets
      ? compareTargets.some((target) => target.profile.apiMode === "responses" && target.profile.responsesTransport === "websocket")
      : runApiMode === "responses" && responsesTransport === "websocket";
    if (usesWebSocket && input.kernelRuntimeMode === "remote" && !runtimePlatform.isAndroid) {
      set({
        errorMessage: "当前远程内核模式暂不支持 Responses WebSocket mode，请切回本地内核或关闭该开关。",
        errorCanRetry: false,
        errorRawPath: null,
      });
      return;
    }
    const concurrencyLimit = normalizeConcurrencyLimit(runProfile?.concurrencyLimit ?? 0);
    // 换渠道重试只用指定的那个渠道，不再往备用上游切。
    const fallbackProfile = !compareTargets && !retryTarget && activeProfile?.fallbackProfileId
      ? input.profiles.find((profile) => profile.id === activeProfile.fallbackProfileId) ?? null
      : null;
    const fallbackProfileKey = fallbackProfile
      ? await GetStoredAPIKey(keyringUserFor(fallbackProfile.id)).catch(() => "")
      : "";
    if (compareTargets) {
      // 每个渠道各算各的并发：这次要给它发 comparePer 个。
      for (const { profile } of compareTargets) {
        const limit = normalizeConcurrencyLimit(profile.concurrencyLimit ?? 0);
        if (limit <= 0) continue;
        const available = limit - workspaceRunningCount(get(), profile.apiMode);
        if (available < comparePer) {
          set({
            errorMessage: `生图渠道「${profile.name}」并发限制 ${limit},当前还可提交 ${Math.max(0, available)} 个,这次对比要给它发 ${comparePer} 个。`,
            errorCanRetry: false,
            errorRawPath: null,
          });
          return;
        }
      }
    } else if (concurrencyLimit > 0) {
      const activeCount = workspaceRunningCount(get(), runApiMode);
      const available = concurrencyLimit - activeCount;
      const requiredConcurrency = requestedConcurrency;
      if (available < requiredConcurrency) {
        const apiLabel = runApiMode === "responses" ? "Responses API" : "Images API";
        set({
          errorMessage: batchProcessEnabled
            ? `${apiLabel} 并发限制 ${concurrencyLimit},当前还可提交 ${Math.max(0, available)} 个,批处理并发需要 ${requiredConcurrency} 个。`
            : loopEnabled
            ? `${apiLabel} 并发限制 ${concurrencyLimit},当前还可提交 ${Math.max(0, available)} 个,循环模式并发需要 ${requiredConcurrency} 个。`
            : `${apiLabel} 并发限制 ${concurrencyLimit},当前还可提交 ${Math.max(0, available)} 个,本次需要 ${requiredConcurrency} 个。`,
          errorCanRetry: false,
          errorRawPath: null,
        });
        return;
      }
    }
    let effectiveSources = input.sources;
    let annotationDimensions: { w: number; h: number } | null = null;
    // 标注说明图生成成功时为 true：提示词换成说明图的说法，否则退回纯文字方位。
    let annotationGuided = false;
    if (input.mode === "edit" && !batchProcessEnabled && input.annotations.length > 0 && input.currentImage) {
      let annotationTarget = await materializeHistoryItem(input.currentImage).catch(() => null);
      annotationTarget = await ensureFullHistoryItem(annotationTarget).catch(() => annotationTarget);
      const targetPath = annotationTarget?.savedPath?.trim() ?? "";
      if (!annotationTarget || !targetPath) {
        set({
          errorMessage: "无法读取标注所在的画布图。请重新导入图片后再添加参考图。",
          errorCanRetry: false,
          errorRawPath: null,
        });
        return;
      }
      const existingTarget = input.sources.find((source) => source.path === targetPath);
      const targetSource: SourceImage = existingTarget ?? {
        path: targetPath,
        name: targetPath.split(/[\\/]/).pop() ?? "annotation-source.png",
        size: 0,
        imageBlob: annotationTarget.previewUrl ? null : (annotationTarget.previewBlob ?? annotationTarget.imageBlob ?? null),
        imageB64: annotationTarget.previewUrl ? undefined : annotationTarget.imageB64,
        previewUrl: annotationTarget.previewUrl,
        previewWidth: annotationTarget.previewWidth,
        previewHeight: annotationTarget.previewHeight,
      };
      effectiveSources = prioritizeImageSource(input.sources, targetSource);

      const targetB64 = annotationTarget.imageB64 || await ReadImageAsBase64(targetPath).catch(() => "");
      annotationDimensions = await loadImageDims(targetB64);
      if (!annotationDimensions) {
        annotationDimensions = await loadImageDimensionsFromSource(annotationTarget.fullUrl || annotationTarget.previewUrl || "");
      }
      // 原图 + 全部标注画一张说明图，作为第 2 张插在原图后面。
      if (countDrawableAnnotations(input.annotations) > 0) {
        const guide = await prepareAnnotationGuide({
          annotations: input.annotations,
          dimensions: annotationDimensions,
          sourceB64: targetB64,
          fallbackURL: annotationTarget.fullUrl || annotationTarget.previewUrl || "",
        });
        if (guide) {
          effectiveSources = [effectiveSources[0], guide, ...effectiveSources.slice(1)];
          annotationGuided = true;
        } else {
          get().pushToast("画不出标注说明图，这次只把标注位置写进了提示词", "warn", 6000);
        }
      }
    }

    let editSourcePaths: string[] = [];
    if (input.mode === "edit" && !batchProcessEnabled) {
      editSourcePaths = effectiveSources.map((src) => src.path).filter(Boolean);
      if (editSourcePaths.length === 0 && input.currentImage) {
        const materialized = await materializeHistoryItem(input.currentImage).catch(() => null);
        if (materialized?.savedPath) {
          editSourcePaths = [materialized.savedPath];
        }
      }
      if (editSourcePaths.length === 0) {
        set({
          errorMessage: runtimePlatform.isAndroid
            ? "图生图模式需要先从相册或历史添加源图"
            : "图生图模式需要先添加源图(或从文件管理器拖图到画板)",
          errorCanRetry: false,
          errorRawPath: null,
        });
        return;
      }
    }

    // 出图始终落在当前工作区（队列只会在它自己的工作区当前时才起下一项）。
    const workspaceId = get().activeWorkspaceId;
    const clearCurrentForNewRun = input.mode === "generate";
    const runPatch = {
      errorMessage: null,
      errorCanRetry: false,
      errorRawPath: null,
      progress: null,
      streamPreview: null,
      streamPreviews: {},
      lastLogLine: "",
      isRunning: true,
      jobsTotal: requestedJobCount,
      jobsCompleted: 0,
      runningJobs: [],
    };
    // 对比出图的渠道在前面按各自的协议查过了。换渠道重试按那个渠道查。
    if (!compareTargets && hasMaskDraft && (provider === "google" || provider === "grok")) {
      set({
        errorMessage: `${provider === "google" ? "Google Interactions" : "Grok Imagine"} 不支持 OpenAI 蒙版参数，请清空蒙版或切换上游`,
        errorCanRetry: false,
        errorRawPath: null,
      });
      return;
    }
    if (hasMaskDraft && input.mode !== "edit") {
      set({
        errorMessage: "蒙版只能用于图生图。请重新进入蒙版工具，让当前画布图成为主参考图。",
        errorCanRetry: false,
        errorRawPath: null,
      });
      return;
    }
    let maskDataURL: string | null = null;
    if (hasMaskDraft) {
      const maskTargetPath = input.maskTargetPath || editSourcePaths[0] || "";
      if (!maskTargetPath || maskTargetPath !== editSourcePaths[0]) {
        set({
          errorMessage: "蒙版目标已不是第一张参考图。请重新进入蒙版工具确认目标后再提交。",
          errorCanRetry: false,
          errorRawPath: null,
        });
        return;
      }
      const sourceB64 = await ReadImageAsBase64(maskTargetPath).catch(() => "");
      const maskTargetDims = await loadImageDims(sourceB64);
      if (!maskTargetDims) {
        set({
          errorMessage: "无法读取蒙版目标图的真实尺寸。请重新导入源图后再试。",
          errorCanRetry: false,
          errorRawPath: null,
        });
        return;
      }
      maskDataURL = await renderMaskPNGDataURL({
        dimensions: maskTargetDims,
        baseMaskDataURL: input.maskDataURL,
        strokes: input.strokes,
      }).catch(() => null);
      if (!maskDataURL) {
        set({
          errorMessage: "当前蒙版没有可编辑区域，请先涂抹需要修改的范围。",
          errorCanRetry: false,
          errorRawPath: null,
        });
        return;
      }
    }
    const maskB64 = maskDataURL ? stripDataURLPrefix(maskDataURL) : "";
    // 发之前要不要先问一句：提示词变量张数多，或者预计花费超过上限（换渠道重试
    // 按那个渠道的单价算）。队列里的项目在入队时问过了，轮到它时不再打扰——用户
    // 可能已经走开。
    if ((listPlan || !options.skipConfirm) && !await confirmPlannedRun(input, requestedJobCount, { profileOverride: retryProfile, listPlan })) return;
    if (list && (live.activeWorkspaceId !== workspaceId || workspaceId !== get().activeWorkspaceId || list !== get().promptLists[workspaceId])) return;
    // 问话期间别的地方可能已经起跑了（比如队列接着跑的下一项）。用户自己点的
    // 这一次不能悄悄吞掉，说一声。
    if (get().isRunning) {
      if (!options.input) get().pushToast("已经有一轮在出图了，这次没有发出去。", "warn", 6000);
      return;
    }
    if (options.workspaceId && (options.workspaceId !== workspaceId || workspaceId !== get().activeWorkspaceId)) {
      get().pushToast("对话已切换，请重新发送", "warn");
      return;
    }
    stopLoopRun(workspaceId);
    // 从这里起这一轮就算发出去了。
    options.onStarted?.();
    // 对比格子上标的渠道：名字，和输入框模型切换里显示的那个模型。
    const compareLabels = compareTargets?.map(({ profile }) => ({
      profileId: profile.id,
      name: profile.name.trim() || upstreamHost(profile.baseURL),
      model: requestModelSlot(profile).effective,
    })) ?? [];
    // 画布上的当前图按实时状态清，不按快照：排队那一项出图时，画布上是用户
    // 这会儿看着的那张。
    const canvasImage = get().currentImage;
    // 标注随这一轮发出去了就清掉。排队那一项的标注入队时已经从画布上拿走了，
    // 这会儿画布上的是用户之后新画的、留给下一次的；只有这一轮要清掉画布图时
    // 才跟着清。
    const keepAnnotations = !!options.input && !clearCurrentForNewRun;
    set({
      ...runPatch,
      // 张数是输入框里的设置：手动出图时顺手规整一下；排队那一项用的是快照里的
      // 张数，不能拿它覆盖用户现在填的。
      ...(options.input ? {} : { batchCount }),
      batchResults: [],
      // 只为已启动的任务显示占位格，避免大目录一开始就挂几百个动画。
      ...(list && listPlan ? { promptLists: { ...get().promptLists, [workspaceId]: {
        ...list, failed: [], completed: 0, total: listPlan.lines.length,
      } } } : {}),
      batchRetry: batchRetryWithout(get(), workspaceId),
      runSlots: beginRunSlots(get(), workspaceId, requestedConcurrency, {
        ...(compareTargets ? { compare: buildRunSlotCompare(compareLabels, comparePer) } : {}),
        ...(variants ? { variants: buildRunSlotVariants(variants, batchCount) } : {}),
      }),
      resultGridOpen: requestedJobCount > 1,
      compareB: null,
      currentImage: clearCurrentForNewRun ? null : canvasImage,
      annotations: keepAnnotations ? get().annotations : [],
      workspaces: patchWorkspaceRuntime(get().workspaces, workspaceId, {
        ...runPatch,
        currentImageId: clearCurrentForNewRun ? null : canvasImage?.id ?? null,
        batchResultIds: [],
        resultGridOpen: requestedJobCount > 1,
      }),
    });
    // 一条提示词要加工的东西：标注说明、风格后缀、「保持不变」、参考图分工。
    // 提示词变量展开出来的每一条都各自走一遍，所以写成函数。
    const annotationPromptDimensions = annotationDimensions
      ?? (input.currentImage?.imageB64 ? imageDims(input.currentImage.imageB64) : null);
    const sentSources = effectiveSources;
    const augmentPrompt = (text: string): string => {
      // 画出说明图了就说清楚两张图各是什么；画不出来退回原来那句粗略方位。
      let out = batchProcessEnabled ? text : annotationGuided
        ? applyAnnotationGuidePrompt(text, input.annotations, annotationPromptDimensions)
        : augmentPromptWithAnnotations(text, input.annotations, annotationPromptDimensions);
      // Append style chip suffix if the user picked one (other than "全部").
      const styleSuffix = STYLE_SUFFIXES[input.styleTag];
      if (styleSuffix) out = `${out}, ${styleSuffix}`;
      // 图生图勾了「保持不变」的部分，约束写在提示词末尾。
      out = applyEditKeep(out, input.editKeep, input.mode);
      // 参考图分工按最终发出去的顺序编号：说明图插进来后，后面的图都往后挪一位。
      return batchProcessEnabled ? out : applySourceRoles(out, sentSources, input.mode);
    };
    // 有变量时 basePayload 带的是第一种组合，每个 job 再换成自己那条；
    // 「重试上一次」也就重试第一种组合。
    const augmentedPrompt = augmentPrompt(variants ? variants[0].prompt : input.prompt);

    const editReferenceDimensions = effectiveSources[0]?.previewWidth && effectiveSources[0]?.previewHeight
      ? { width: effectiveSources[0].previewWidth, height: effectiveSources[0].previewHeight }
      : input.currentImage?.previewWidth && input.currentImage?.previewHeight
        ? { width: input.currentImage.previewWidth, height: input.currentImage.previewHeight }
        : null;
    // 按某个渠道的能力换算这次的尺寸。图生图跟随参考图比例时，按第一张参考图的比例算。
    // 对比出图每个渠道各算一次，所以写成函数。
    const resolveSizeFor = (capability: { apiMode: APIMode; requestPolicy: RequestPolicy; imageModelID?: string }): SizeValue => {
      if (input.mode === "edit" && !batchProcessEnabled && input.editAutoAspectResolution !== "") {
        const resolution = normalizeResolutionSelection(input.editAutoAspectResolution || "1k", capability);
        return buildReferenceResolutionSizeSelection(
          resolution === "auto" ? "1k" : resolution,
          editReferenceDimensions,
          capability,
          input.customAspectRatios,
        );
      }
      return normalizeSizeSelection(input.size, capability, input.customAspectRatios);
    };
    // 换渠道重试时尺寸和质量也按那个渠道的能力换算。
    const runCapability = retryProfile
      ? { apiMode: retryProfile.apiMode, requestPolicy: retryProfile.requestPolicy, imageModelID: retryProfile.imageModelID }
      : { apiMode: input.apiMode, requestPolicy: input.requestPolicy, imageModelID: input.imageModelID };
    const resolvedSize = resolveSizeFor(runCapability);
    const resolvedQuality = normalizeQualitySelection(input.quality, runCapability.imageModelID);
    const streamPreviewDisableReason = getStreamPreviewDisableReason({
      enabled: input.protectStreamPreview,
      isAndroid: runtimePlatform.isAndroid,
      requestedConcurrency,
      resolvedSize,
    });
    const forceDisableStreamPreview = streamPreviewDisableReason !== null;

    const basePayload: GenerateOptionsLike = {
      apiKey: input.apiKey,
      customHeaders: activeProfile?.customHeaders,
      mode: input.mode,
      requestedJobId: "",
      prompt: augmentedPrompt,
      size: resolvedSize,
      quality: resolvedQuality,
      outputFormat: input.outputFormat,
      frameCount: normalizeGIFFrameCount(input.frameCount),
      frameDurationMs: normalizeGIFFrameDurationMs(input.frameDurationMs),
      imagePaths: editSourcePaths,
      imagePath: "",
      maskB64: maskB64,
      seed: input.seed,
      negativePrompt: input.negativePrompt,
      background: input.background,
      outputCompression: input.outputCompression,
      inputFidelity: input.inputFidelity,
      imageStyle: input.imageStyle,
      moderation: input.moderation,
      userIdentifier: input.userIdentifier,
      baseURL: cleanedBaseURL,
      textModelID: input.textModelID,
      imageModelID: input.imageModelID,
      reasoningEffort: input.reasoningEffort,
      provider,
      proxyMode: input.proxyMode,
      proxyURL: input.proxyURL,
      responsesTransport: input.responsesTransport,
      requestPolicy: input.requestPolicy,
      imagesNewAPICompat: input.imagesNewAPICompat,
      allowInsecureConnection: activeProfile?.allowInsecureConnection === true,
      apiMode: runApiMode,
      noPromptRevision: true,
      concurrencyLimit,
      partialImages: input.partialImages,
      autoRetryCount: input.autoRetryCount,
      fallbackProfile: fallbackProfile && fallbackProfileKey.trim() && fallbackProfile.baseURL.trim()
        ? {
            baseURL: cleanBaseURL(fallbackProfile.baseURL),
            apiKey: fallbackProfileKey.trim(),
            customHeaders: fallbackProfile.customHeaders,
            textModelID: fallbackProfile.textModelID,
            imageModelID: fallbackProfile.imageModelID,
            reasoningEffort: fallbackProfile.reasoningEffort,
            provider: fallbackProfile.provider ?? "openai",
            apiMode: fallbackProfile.apiMode,
            responsesTransport: fallbackProfile.responsesTransport ?? "sse",
            requestPolicy: fallbackProfile.requestPolicy,
            imagesNewAPICompat: fallbackProfile.imagesNewAPICompat === true,
            allowInsecureConnection: fallbackProfile.allowInsecureConnection === true,
          }
        : undefined,
      autoRetryEnabled: batchProcessEnabled ? batchProcess.retryOnFailure : input.autoRetryEnabled,
      // 把这次的参数写进 PNG（桌面端出图时）；开关在设置的「输出」页，默认关闭。它是
      // 应用设置不是这一次的输入，按现在的值算，不跟着队列快照走。
      embedParameters: get().embedImageParams,
      // Partial frames are not locally composited with the mask and would show
      // temporary drift in protected areas. Keep masked edits on final-only.
      disablePreview: !!maskB64 || input.partialImages === 0 || (loopEnabled && !loopGeneration.livePreview) || forceDisableStreamPreview,
      // 换渠道重试：这一次的 Key、模型和协议都换成指定的那个渠道，并且不带备用上游。
      ...(retryTarget ? retryRequestFields(retryTarget) : null),
    };
    const remotePayload: RuntimeGenerateOptions = {
      ...basePayload,
      sourceImages: input.mode === "edit" && !batchProcessEnabled
        ? options.chat ? effectiveSources.map(({ originHistoryId, ...source }) => source) : effectiveSources
        : undefined,
    };
    const persistedPayload = basePayload;

    if (!listPlan && input.prompt.trim()) {
      const ph = [input.prompt, ...get().promptHistory.filter((p) => p !== input.prompt)].slice(0, 50);
      set({ promptHistory: ph });
      try { localStorage.setItem("gptcodex.promptHistory", JSON.stringify(ph)); } catch {}
    }
    set({
      lastPayload: persistedPayload,
      workspaces: patchWorkspaceRuntime(get().workspaces, workspaceId, { lastPayload: persistedPayload }),
    });
    if (forceDisableStreamPreview && input.partialImages > 0 && (!loopEnabled || loopGeneration.livePreview)) {
      get().pushToast(
        streamPreviewDisableReason === "android_large_size"
          ? `当前大尺寸任务已自动关闭流式预览，优先保证最终图完整。`
          : runtimePlatform.isAndroid
            ? `并发 ${requestedConcurrency} 路任务已自动关闭流式预览，优先保证最终图完整。`
            : `高并发(${requestedConcurrency})已自动关闭流式预览，优先保证最终图完整。`,
        "info",
        5000,
      );
    }

    const snapshotBase = {
      ...(options.chat ? { chat: { ...options.chat } } : {}),
      failureAlert: createFailureAlertGate(),
      workspaceId,
      apiMode: runApiMode,
      upstream: {
        primary: {
          profileId: runProfile?.id ?? "",
          profileName: runProfile?.name?.trim() || upstreamHost(cleanedBaseURL),
          host: upstreamHost(cleanedBaseURL),
          provider,
          apiMode: runApiMode,
          model: runCapability.imageModelID ?? input.imageModelID,
        },
        fallback: basePayload.fallbackProfile && fallbackProfile
          ? {
              profileId: fallbackProfile.id,
              profileName: fallbackProfile.name?.trim() || upstreamHost(fallbackProfile.baseURL),
              host: upstreamHost(fallbackProfile.baseURL),
              provider: fallbackProfile.provider ?? "openai",
              apiMode: fallbackProfile.apiMode,
              model: fallbackProfile.imageModelID || input.imageModelID,
            }
          : null,
      },
      upstreamModels: {
        primary: runProfile ? requestModelSlot(runProfile).effective : input.imageModelID,
        fallback: basePayload.fallbackProfile && fallbackProfile ? requestModelSlot(fallbackProfile).effective : "",
      },
      size: resolvedSize,
      quality: resolvedQuality,
      outputFormat: input.outputFormat,
      sources: effectiveSources,
      currentImage: input.currentImage,
      styleTag: input.styleTag,
      loopGeneration,
      editSourceMode: input.editSourceMode,
    } as const;

    if (listPlan) {
      // 和目录批处理共用调度、停止和结果槽位。每次只启动一张，按原行号归并变量和多张结果。
      const controller: LoopRunController = {
        workspaceId, totalJobs: requestedJobCount, maxConcurrent: 1, launchedJobs: 0,
        busySlots: new Set<number>(), mode: input.mode, payload: remotePayload, snapshotBase,
        perRow: batchCount, stopped: false,
        listRows: listPlan.rows.map(row => ({ ...row, prompt: augmentPrompt(row.prompt) })),
      };
      loopRunControllers.set(workspaceId, controller);
      launchQueuedLoopJobs(controller);
      return;
    }

    if (batchProcessEnabled) {
      const controller: LoopRunController = {
        workspaceId,
        totalJobs: batchProcess.discoveredSources.length,
        maxConcurrent: requestedConcurrency,
        launchedJobs: 0,
        busySlots: new Set<number>(),
        mode: input.mode,
        payload: remotePayload,
        snapshotBase,
        batchSources: batchProcess.discoveredSources,
        batchOutputDir: batchProcess.outputMode === "custom_dir" ? batchProcess.outputDir : "",
        batchOutputPrefix: batchProcess.fileNamePrefix,
        batchAutoAspectResolution: batchProcess.autoAspectResolution,
        batchCapabilityInput: runCapability,
        batchCustomAspectRatios: input.customAspectRatios,
        stopped: false,
      };
      loopRunControllers.set(workspaceId, controller);
      launchQueuedLoopJobs(controller);
      return;
    }

    if (loopEnabled) {
      const controller: LoopRunController = {
        workspaceId,
        totalJobs: requestedJobCount,
        maxConcurrent: requestedConcurrency,
        launchedJobs: 0,
        busySlots: new Set<number>(),
        mode: input.mode,
        payload: remotePayload,
        snapshotBase,
        stopped: false,
      };
      loopRunControllers.set(workspaceId, controller);
      launchQueuedLoopJobs(controller);
      return;
    }

    if (compareTargets) {
      // 每个渠道用自己的地址、Key、模型和协议，尺寸和质量按它自己的能力换算；
      // 同一轮的几个渠道用同一个种子，比的才是渠道本身。
      compareTargets.forEach(({ profile, apiKey }, profileIndex) => {
        const capability = { apiMode: profile.apiMode, requestPolicy: profile.requestPolicy, imageModelID: profile.imageModelID };
        const size = resolveSizeFor(capability);
        const quality = normalizeQualitySelection(input.quality, profile.imageModelID);
        const baseURL = cleanBaseURL(profile.baseURL);
        const profileProvider = profile.provider ?? "openai";
        const payload: RuntimeGenerateOptions = {
          ...remotePayload,
          apiKey,
          customHeaders: profile.customHeaders,
          baseURL,
          textModelID: profile.textModelID,
          imageModelID: profile.imageModelID,
          reasoningEffort: profile.reasoningEffort,
          provider: profileProvider,
          responsesTransport: profile.responsesTransport ?? "sse",
          requestPolicy: profile.requestPolicy,
          imagesNewAPICompat: profile.imagesNewAPICompat === true,
          allowInsecureConnection: profile.allowInsecureConnection === true,
          apiMode: profile.apiMode,
          concurrencyLimit: normalizeConcurrencyLimit(profile.concurrencyLimit ?? 0),
          size,
          quality,
          fallbackProfile: undefined,
        };
        const primary: UpstreamTarget = {
          profileId: profile.id,
          profileName: compareLabels[profileIndex].name,
          host: upstreamHost(baseURL),
          provider: profileProvider,
          apiMode: profile.apiMode,
          model: profile.imageModelID,
        };
        for (let round = 0; round < comparePer; round++) {
          const slot = compareSlotIndex(profileIndex, round, compareTargets.length);
          void launchOneJob(input.mode, { ...payload, seed: input.seed ? input.seed + round : 0 }, {
            ...snapshotBase,
            apiMode: profile.apiMode,
            upstream: { primary, fallback: null },
            upstreamModels: { primary: compareLabels[profileIndex].model, fallback: "" },
            size,
            quality,
            batchIndex: slot,
            previewSlotIndex: slot,
          });
        }
      });
      return;
    }

    if (variants) {
      // 提示词变量：每种组合各出 batchCount 张，每个 job 带自己那条展开后的
      // 提示词（历史记录里存的就是它，所以「用这组参数重新生成」只重出这一种）。
      // 同一轮的几种组合用同一个种子，差别才只在提示词上。
      variants.forEach((variant, variantIndex) => {
        const prompt = augmentPrompt(variant.prompt);
        for (let round = 0; round < batchCount; round++) {
          const slot = variantSlotIndex(variantIndex, round, batchCount);
          const payload: RuntimeGenerateOptions = {
            ...remotePayload,
            prompt,
            seed: input.seed ? input.seed + round : 0,
          };
          void launchOneJob(input.mode, payload, {
            ...snapshotBase,
            batchIndex: slot,
            previewSlotIndex: slot,
          });
        }
      });
      return;
    }

    for (let i = 0; i < batchCount; i++) {
      const jobSeed = input.seed ? input.seed + i : 0;
      const p: RuntimeGenerateOptions = { ...remotePayload, seed: jobSeed };
      void launchOneJob(input.mode, p, {
        ...snapshotBase,
        batchIndex: i,
        previewSlotIndex: i,
      });
    }
  },

  cancel: async () => {
    const s = get();
    const workspaceId = s.activeWorkspaceId;
    stopLoopRun(workspaceId);
    // 用户主动停止：队列跟着停住，不要自动接着跑下一项。
    runQueue.pauseRunQueue(workspaceId);
    const ids = [...s.runningJobs];
    // Cancel every concurrent job in the batch.
    for (const id of ids) {
      EventsOff(`progress:${id}`, `log:${id}`, `preview:${id}`, `result:${id}`, `error:${id}`);
    }
    const nextMeta = { ...get().runningJobMeta };
    for (const id of ids) delete nextMeta[id];
    const runPatch = {
      errorMessage: null,
      errorCanRetry: false,
      errorRawPath: null,
      isRunning: false,
      runningJobs: [],
      progress: null,
      streamPreview: null,
      streamPreviews: {},
      jobsTotal: 0,
      jobsCompleted: 0,
    };
    set({
      ...runPatch,
      runningJobMeta: nextMeta,
      workspaces: patchWorkspaceRuntime(get().workspaces, workspaceId, runPatch),
    });
    await Promise.allSettled(ids.map((id) => wailsCancel(id)));
  },

  enqueueRun: async () => runQueue.enqueueRun(),
  removeQueuedRun: (id) => runQueue.removeQueuedRun(id),
  clearRunQueue: () => runQueue.clearRunQueue(),
  resumeRunQueue: () => runQueue.resumeRunQueue(),

  applyHistoryParams: (item) => imageActions.applyHistoryParams(item),
  regenerateFromHistory: async (item, run) => imageActions.regenerateFromHistory(item, run),
  viewSourceOnCanvas: async (index) => imageActions.viewSourceOnCanvas(index),
  compareSourceOnCanvas: async (index) => imageActions.compareSourceOnCanvas(index),
  reuseAsSource: async (item, originHistoryId) => imageActions.reuseAsSource(item, originHistoryId),
  deleteHistoryItem: async (id) => imageActions.deleteHistoryItem(id),
  deleteHistoryItems: async (ids, options) => imageActions.deleteHistoryItems(ids, options),
  toggleHistoryStar: async (id) => imageActions.toggleHistoryStar(id),
  clearHistory: async () => imageActions.clearHistory(),
  saveCurrentImageAs: async () => imageActions.saveCurrentImageAs(),

  bootstrap: async () => {
    const previewScenario = readPreviewScenario();
    if (previewScenario === "mac-workspace" || previewScenario === "windows-right-rail") {
      const workspaceId = genId();
      const preview = previewScenario === "windows-right-rail"
        ? buildWindowsRightRailPreview(workspaceId)
        : buildMacWorkspacePreview(workspaceId);
      await SetKeepLogsEnabled(readKeepLogs()).catch(() => undefined);
      await SetCleanupPreviewCacheOnExitEnabled(readCleanupPreviewCacheOnExit()).catch(() => undefined);
      applyTheme(previewScenario === "windows-right-rail" ? "light" : "dark");
      document.documentElement.style.setProperty("--font-scale", "1");
      setKernelRuntimeMode("auto");
      const workspaceState = preview.workspace;
      set({
        apiKey: "sk-preview",
        mode: workspaceState.mode,
        prompt: workspaceState.prompt,
        negativePrompt: workspaceState.negativePrompt,
        size: workspaceState.size,
        quality: workspaceState.quality,
        outputFormat: workspaceState.outputFormat,
        frameCount: normalizeGIFFrameCount(workspaceState.frameCount),
        frameDurationMs: normalizeGIFFrameDurationMs(workspaceState.frameDurationMs),
        seed: workspaceState.seed,
        background: workspaceState.background,
        outputCompression: workspaceState.outputCompression,
        inputFidelity: workspaceState.inputFidelity,
        imageStyle: workspaceState.imageStyle,
        moderation: workspaceState.moderation,
        userIdentifier: "",
        partialImages: workspaceState.partialImages,
        autoRetryEnabled: true,
        autoRetryCount: DEFAULT_AUTO_RETRY_COUNT,
        kernelRuntimeMode: "auto",
        baseURL: preview.profile.baseURL,
        textModelID: preview.profile.textModelID,
        imageModelID: preview.profile.imageModelID,
        reasoningEffort: preview.profile.reasoningEffort,
        proxyMode: "system",
        proxyURL: "",
        apiMode: preview.profile.apiMode,
        responsesTransport: preview.profile.responsesTransport ?? "sse",
        requestPolicy: preview.profile.requestPolicy,
        noPromptRevision: true,
        profiles: [preview.profile],
        activeProfileId: preview.profile.id,
        aiProfileId: preview.profile.apiMode === "responses" ? preview.profile.id : "",
        sources: preview.sources,
        runningJobs: [],
        jobsTotal: 0,
        jobsCompleted: 0,
        progress: null,
        streamPreview: null,
        streamPreviews: {},
        lastLogLine: "",
        errorMessage: null,
        errorRawPath: null,
        isRunning: false,
        lastPayload: null,
        runningJobMeta: {},
        currentImage: preview.currentImage,
        history: preview.history,
        historyHasMore: false,
        historyLoading: false,
        historyCursor: null,
        batchResults: [],
        resultGridOpen: false,
        historyRailCollapsed: false,
        historyTimelineOpen: false,
        tool: "pan",
        brushSize: 24,
        brushMode: "paint",
        annotationKind: "rect",
        annotationColor: "#ff4d4d",
        selectedAnnotationId: null,
        maskDataURL: null,
        strokes: [],
        annotations: [],
        compareB: null,
        compareSplit: 0.5,
        toasts: [],
        recentDurations: preview.history.map((item) => item.elapsedSec ?? 0).filter((value) => value > 0),
        viewZoom: 1,
        canvasViewResetTick: 0,
        fullscreen: false,
        promptHistory: [],
        promptTemplates: preview.promptTemplates ?? [],
        batchCount: workspaceState.batchCount,
        selectedPresetId: workspaceState.selectedPresetId ?? null,
        editSourceMode: workspaceState.editSourceMode,
        editAutoAspectResolution: normalizeAutoAspectResolutionPreset(workspaceState.editAutoAspectResolution),
        batchProcess: normalizeBatchProcessConfig(workspaceState.batchProcess),
        loopGeneration: normalizeLoopGenerationConfig(workspaceState.loopGeneration),
        presets: preview.presets ?? [],
        customAspectRatios: [],
        theme: previewScenario === "windows-right-rail" ? "light" : "dark",
        fontScale: 1,
        workspaces: [workspaceState],
        activeWorkspaceId: workspaceId,
        styleTag: preview.currentImage.styleTag ?? "",
        undoStack: [],
        redoStack: [],
        resultDetail: null,
        settingsOpen: false,
        isTestingKey: false,
        isOptimizingPrompt: false,
        isInferringPrompt: false,
        isTranslatingPrompt: false,
        promptTranslation: null,
        promptBeforeClear: null,
        customAspectRatioModalOpen: false,
        customSizeModalOpen: false,
        upstreamModalOpen: false,
        upstreamReturnTarget: "app",
        starPromptOpen: false,
        starPromptSource: "auto",
        savePromptRequest: null,
        savePromptQueue: [],
        savePromptSuppressed: readSavePromptSuppressed(),
        embedImageParams: readEmbedImageParams(),
        keepLogs: readKeepLogs(),
        cleanupPreviewCacheOnExit: readCleanupPreviewCacheOnExit(),
        completionSound: readCompletionSoundConfig(),
        completionNotification: readCompletionNotificationConfig(),
        completionNotificationPermission: readSystemNotificationPermission(),
        ignoredReleaseTag: readIgnoredReleaseTag(),
        appUpdate: null,
        appUpdateModalOpen: false,
        autoCheckAppUpdates: readAutoCheckAppUpdates(),
      });
      return;
    }

    // 第一次用上本地数据库时要导入旧版留在 WebView 里的历史，图多的话要等一会儿，告诉用户在做什么。
    let historyImportNoticeShown = false;
    const historyImportNoticeTimer = setInterval(() => {
      if (historyImportNoticeShown || !webHistoryImportState().running) return;
      historyImportNoticeShown = true;
      get().pushToast(HISTORY_IMPORT_NOTICE, "info", 0);
    }, 1000);
    let historyLoadError: unknown = null;
    let initialHistoryPage: HistoryPageResult;
    try {
      await importCompatibilityStateIfNewer().catch((error) => {
        if (typeof console !== "undefined") console.warn("compat import failed", error);
        return false;
      });
      initialHistoryPage = await loadHistoryPage({ limit: INITIAL_HISTORY_LOAD }).catch((error) => {
        if (typeof console !== "undefined") console.warn("history load failed", error);
        historyLoadError = error;
        return { items: [] as HistoryItem[], nextCursor: null };
      });
    } finally {
      clearInterval(historyImportNoticeTimer);
    }
    if (historyImportNoticeShown) {
      const notice = get().toasts.find((toast) => toast.text === HISTORY_IMPORT_NOTICE);
      if (notice) get().dismissToast(notice.id);
      const result = webHistoryImportState();
      if (result.failed) {
        get().pushToast("历史记录迁移没有完成，这次先沿用 WebView 里的记录，下次启动会再试。", "warn", 10000);
      } else {
        get().pushToast(`历史记录已迁移到本地数据库，共 ${result.imported} 条。`, "success", 6000);
      }
    }
    const items = mergeHistoryItems(initialHistoryPage.items);
    const historyHasMore = !!initialHistoryPage.nextCursor;
    let promptHistory: string[] = [];
    let promptTemplates: PromptTemplate[] = [];
    let presets: Preset[] = [];
    const customAspectRatios = loadCustomAspectRatios();
    let theme: ThemeMode = "system";
    let fontScale = 1;
    try {
      const raw = localStorage.getItem("gptcodex.promptHistory");
      if (raw) promptHistory = JSON.parse(raw);
    } catch {}
    try {
      const raw = localStorage.getItem("gptcodex.presets");
      if (raw) presets = JSON.parse(raw);
    } catch {}
    promptTemplates = readStoredPromptTemplates();
    try {
      const raw = localStorage.getItem("gptcodex.theme");
      if (raw === "system" || raw === "light" || raw === "dark") theme = raw;
    } catch {}
    try {
      const raw = localStorage.getItem("gptcodex.fontScale");
      const n = Number(raw);
      if (!Number.isNaN(n) && n > 0.5 && n < 2) fontScale = n;
    } catch {}
    let kernelRuntimeMode: KernelRuntimeMode = "auto";
    try {
      const v = localStorage.getItem("gptcodex.kernelRuntimeMode");
      if (v === "remote" || (v === "local" && !readRuntimePlatformState().isAndroid)) kernelRuntimeMode = v;
    } catch {}
    const keepLogs = readKeepLogs();
    const cleanupPreviewCacheOnExit = readCleanupPreviewCacheOnExit();
    const completionSound = readCompletionSoundConfig();
    const completionNotification = readCompletionNotificationConfig();
    const completionNotificationPermission = readSystemNotificationPermission();
    const ignoredReleaseTag = readIgnoredReleaseTag();
    const autoCheckAppUpdates = readAutoCheckAppUpdates();
    const noPromptRevision = true;
    const proxyConfig = loadProxyConfig();
    let outputFormat: OutputFormatValue = "png";
    try {
      const v = localStorage.getItem("gptcodex.outputFormat");
      if (v === "png" || v === "jpeg" || v === "webp" || v === "gif" || v === "svg") outputFormat = v;
    } catch {}
    let frameCount = DEFAULT_GIF_FRAME_COUNT;
    let frameDurationMs = DEFAULT_GIF_FRAME_DURATION_MS;
    try {
      frameCount = normalizeGIFFrameCount(localStorage.getItem("gptcodex.frameCount"));
      frameDurationMs = normalizeGIFFrameDurationMs(localStorage.getItem("gptcodex.frameDurationMs"));
    } catch {}
    let background: BackgroundValue = "auto";
    try {
      background = normalizeBackgroundValue(localStorage.getItem("gptcodex.background"));
    } catch {}
    let outputCompression = 100;
    try {
      outputCompression = normalizeOutputCompressionValue(localStorage.getItem("gptcodex.outputCompression"));
    } catch {}
    let inputFidelity: InputFidelityValue = "auto";
    try {
      inputFidelity = normalizeInputFidelityValue(localStorage.getItem("gptcodex.inputFidelity"));
    } catch {}
    let imageStyle: ImageStyleValue = "default";
    try {
      imageStyle = normalizeImageStyleValue(localStorage.getItem("gptcodex.imageStyle"));
    } catch {}
    let moderation: ModerationValue = "low";
    try {
      const v = localStorage.getItem("gptcodex.moderation");
      if (v === "auto" || v === "low") moderation = v;
    } catch {}
    let userIdentifier = "";
    try {
      userIdentifier = normalizeUserIdentifierValue(localStorage.getItem("gptcodex.userIdentifier"));
    } catch {}
    let partialImages = 1;
    try {
      partialImages = normalizePartialImagesValue(localStorage.getItem("gptcodex.partialImages"));
    } catch {}
    const protectStreamPreview = readProtectStreamPreview();
    const autoRetryEnabled = readAutoRetryEnabled();
    const autoRetryCount = readAutoRetryCount();
    // ---- v0.1.6 profile 列表加载 / 迁移 -----------------------------------
    // 1) 优先读新格式 gptcodex.profiles。
    // 2) 缺失时尝试从老 gptcodex.{responses,images}.* + 老 keyring 项合成 0-2
    //    个 profile,顺手清理老 localStorage 键。
    let profiles = loadStoredProfiles();
    await Promise.all(profiles.map(async profile => {
      if (!profile.customHeaderCount) return;
      try {
        profile.customHeaders = await profileHeaders.load(profile.id);
      } catch {
        // A restored backup may lack its credential slot. Keep this channel
        // invalid until the user replaces or removes the missing header.
        profile.customHeaders = [{ name: "", value: "" }];
        get().pushToast("无法读取「" + profile.name + "」的自定义请求头，请重新配置", "warn", 6000);
      }
    }));
    let activeProfileId = loadStoredActiveProfileId();
    let aiProfileId = loadStoredAIProfileId();
    if (profiles.length === 0) {
      // 检测老格式
      let legacyApiMode: APIMode = "responses";
      try {
        const v = localStorage.getItem("gptcodex.apiMode");
        if (v === "images" || v === "responses") legacyApiMode = v;
      } catch {}
      const legacyResponses = loadModeConfig("responses");
      const legacyImages = loadModeConfig("images");
      // 沿用 v0.1.5 那套 legacy-shared 字段(更老的 gptcodex.baseURL 等)
      const legacyBaseURL  = (() => { try { return localStorage.getItem("gptcodex.baseURL") ?? ""; } catch { return ""; } })();
      const legacyTextID   = (() => { try { return localStorage.getItem("gptcodex.textModelID") ?? ""; } catch { return ""; } })();
      const legacyImageID  = (() => { try { return localStorage.getItem("gptcodex.imageModelID") ?? ""; } catch { return ""; } })();
      if (legacyApiMode === "responses" && legacyBaseURL && !legacyResponses.baseURL) {
        legacyResponses.baseURL = cleanBaseURL(legacyBaseURL);
        legacyResponses.textModelID = legacyTextID;
        legacyResponses.imageModelID = legacyImageID;
      } else if (legacyApiMode === "images" && legacyBaseURL && !legacyImages.baseURL) {
        legacyImages.baseURL = cleanBaseURL(legacyBaseURL);
        legacyImages.imageModelID = legacyImageID;
      }
      const legacySharedKey = loadLegacySharedAPIKey();
      const legacyResponsesKey = await GetStoredAPIKey("responses").catch(() => "")
        || loadLegacyModeAPIKey("responses")
        || (legacyApiMode === "responses" ? legacySharedKey : "");
      const legacyImagesKey = await GetStoredAPIKey("images").catch(() => "")
        || loadLegacyModeAPIKey("images")
        || (legacyApiMode === "images" ? legacySharedKey : "");
      const synth: UpstreamProfile[] = [];
      if (legacyResponses.baseURL || legacyResponsesKey) {
        const id = genProfileId();
        synth.push({
          id,
          name: "Responses · 默认",
          provider: "openai",
          apiMode: "responses",
          responsesTransport: "sse",
          requestPolicy: "openai",
          imagesNewAPICompat: false,
          baseURL: legacyResponses.baseURL,
          textModelID: legacyResponses.textModelID,
          imageModelID: legacyResponses.imageModelID,
          reasoningEffort: "xhigh",
          concurrencyLimit: normalizeConcurrencyLimit(legacyResponses.concurrencyLimit),
          createdAt: Date.now(),
          lastUsedAt: legacyApiMode === "responses" ? Date.now() : undefined,
        });
        if (legacyResponsesKey) {
          try { await SetStoredAPIKey(keyringUserFor(id), legacyResponsesKey); } catch {}
        }
      }
      if (legacyImages.baseURL || legacyImagesKey) {
        const id = genProfileId();
        synth.push({
          id,
          name: "Images · 默认",
          provider: "openai",
          apiMode: "images",
          responsesTransport: "sse",
          requestPolicy: "openai",
          imagesNewAPICompat: false,
          baseURL: legacyImages.baseURL,
          textModelID: legacyImages.textModelID,
          imageModelID: legacyImages.imageModelID,
          reasoningEffort: "xhigh",
          concurrencyLimit: normalizeConcurrencyLimit(legacyImages.concurrencyLimit),
          createdAt: Date.now(),
          lastUsedAt: legacyApiMode === "images" ? Date.now() : undefined,
        });
        if (legacyImagesKey) {
          try { await SetStoredAPIKey(keyringUserFor(id), legacyImagesKey); } catch {}
        }
      }
      if (synth.length > 0) {
        profiles = synth;
        // active = 跟老 apiMode 对应的那个
        const matching = synth.find((p) => p.apiMode === legacyApiMode);
        activeProfileId = (matching ?? synth[0]).id;
        persistProfiles(profiles);
        persistActiveProfileId(activeProfileId);
        // 清掉老的 keyring 项 + localStorage 键(避免下次启动重复迁移)
        try { await DeleteStoredAPIKey("responses"); } catch {}
        try { await DeleteStoredAPIKey("images"); } catch {}
        clearLegacyAPIKeys();
        clearLegacyModeLocalStorage();
      }
    }

    // 决定 active profile 与对应顶层镜像。空列表 → 全置空,后面会自动弹首次配置。
    const activeProfile = pickActiveProfile(profiles, activeProfileId);
    if (activeProfile && activeProfile.id !== activeProfileId) {
      activeProfileId = activeProfile.id;
      persistActiveProfileId(activeProfileId);
    }
    // 只保留仍然有效的单独指定;否则 AI 渠道跟随生图渠道(空 id),
    // 不再把推出来的那条写死成单独指定。
    const normalizedAIProfileId = normalizeAIProfileId(profiles, aiProfileId);
    if (normalizedAIProfileId !== aiProfileId) {
      aiProfileId = normalizedAIProfileId;
      persistAIProfileId(aiProfileId);
    }
    const provider = activeProfile?.provider ?? "openai";
    const apiMode: APIMode = provider === "openai" ? activeProfile?.apiMode ?? "responses" : "images";
    const responsesTransport = activeProfile?.responsesTransport ?? "sse";
    const requestPolicy: RequestPolicy = activeProfile?.requestPolicy ?? "openai";
    const imagesNewAPICompat = activeProfile?.imagesNewAPICompat === true;
    const baseURL = activeProfile?.baseURL ?? "";
    const textModelID = activeProfile?.textModelID ?? "";
    const imageModelID = activeProfile?.imageModelID ?? "";
    const reasoningEffort = activeProfile?.reasoningEffort ?? "xhigh";
    const activeKey = activeProfile
      ? await GetStoredAPIKey(keyringUserFor(activeProfile.id)).catch(() => "")
      : "";
    // Apply theme + font scale to root immediately.
    applyTheme(theme);
    document.documentElement.style.setProperty("--font-scale", String(fontScale));
    setKernelRuntimeMode(kernelRuntimeMode);
    await SetKeepLogsEnabled(keepLogs).catch(() => undefined);
    await SetCleanupPreviewCacheOnExitEnabled(cleanupPreviewCacheOnExit).catch(() => undefined);
    // 用户自定义输出目录 —— 推给 backend,并记为可信输出根。
    const trustedRoots = new Set(loadTrustedOutputRoots());
    try {
      const customOutput = localStorage.getItem("gptcodex.outputDir");
      if (customOutput && customOutput.trim()) {
        await SetOutputDir(customOutput).catch(() => undefined);
        trustedRoots.add(customOutput.trim());
      }
    } catch {}
    const effectiveOutput = await GetOutputDir().catch(() => "");
    if (effectiveOutput) trustedRoots.add(effectiveOutput);
    for (const root of trustedRoots) rememberTrustedOutputRoot(root);
    await registerTrustedOutputRoots(Array.from(trustedRoots));
    // Make sure there's always at least one workspace.
    const wsId = genId();
    const initialWorkspace: Workspace = {
      id: wsId,
      name: "图片 1",
      prompt: "",
      negativePrompt: "",
      mode: "generate",
      size: "1024x1024",
      quality: "medium",
      outputFormat,
      frameCount,
      frameDurationMs,
      seed: 0,
      background,
      outputCompression,
      inputFidelity,
      imageStyle,
      moderation,
      userIdentifier,
      partialImages,
      batchCount: 1,
      selectedPresetId: null,
      editSourceMode: "manual",
      editAutoAspectResolution: "",
      batchProcess: readLastBatch(),
      loopGeneration: defaultLoopGenerationConfig(),
      sources: [],
      currentImageId: null,
      batchResultIds: [],
      resultGridOpen: false,
      runningJobIds: [],
      jobsTotal: 0,
      jobsCompleted: 0,
      progress: null,
      streamPreview: null,
      streamPreviews: {},
      lastLogLine: "",
      errorMessage: null,
      errorRawPath: null,
      lastPayload: null,
    };
    const runtimePlatform = readRuntimePlatformState();
    const shouldAutoOpenSettings = runtimePlatform.isAndroid
      ? false
      : !activeProfile || !activeKey.trim() || !baseURL.trim();
    set({
      apiKey: activeKey, history: items, promptHistory, promptTemplates, presets, customAspectRatios, theme, fontScale,
      historyHasMore,
      historyLoading: false,
      historyCursor: initialHistoryPage.nextCursor,
      provider, apiMode, responsesTransport, requestPolicy, imagesNewAPICompat, baseURL, textModelID, imageModelID, reasoningEffort, kernelRuntimeMode, noPromptRevision,
      proxyMode: proxyConfig.mode,
      proxyURL: proxyConfig.url,
      outputFormat,
      frameCount,
      frameDurationMs,
      background,
      outputCompression,
      inputFidelity,
      imageStyle,
      moderation,
      userIdentifier,
      partialImages,
      autoRetryCount,
      protectStreamPreview,
      autoRetryEnabled,
      profiles,
      activeProfileId,
      aiProfileId,
      workspaces: [initialWorkspace],
      activeWorkspaceId: wsId,
      selectedPresetId: initialWorkspace.selectedPresetId ?? null,
      editSourceMode: initialWorkspace.editSourceMode,
      editAutoAspectResolution: normalizeAutoAspectResolutionPreset(initialWorkspace.editAutoAspectResolution),
      batchProcess: normalizeBatchProcessConfig(initialWorkspace.batchProcess),
      loopGeneration: normalizeLoopGenerationConfig(initialWorkspace.loopGeneration),
      // Android 走首页 hero 引导，不用启动即弹设置；桌面仍保留首次引导。
      settingsOpen: shouldAutoOpenSettings,
      customAspectRatioModalOpen: false,
      customSizeModalOpen: false,
      upstreamModalOpen: false,
      upstreamReturnTarget: shouldAutoOpenSettings ? "settings" : "app",
      savePromptRequest: null,
      savePromptQueue: [],
      savePromptSuppressed: readSavePromptSuppressed(),
      embedImageParams: readEmbedImageParams(),
      keepLogs,
      cleanupPreviewCacheOnExit,
      completionSound,
      completionNotification,
      completionNotificationPermission,
      ignoredReleaseTag,
      appUpdate: null,
      appUpdateModalOpen: false,
      autoCheckAppUpdates,
    });
    enableCompatibilityExport();
    if (historyLoadError) {
      get().pushToast(`历史记录读取失败:${(historyLoadError as any)?.message ?? historyLoadError}`, "error", 0);
    }
    void backfillHistoryPreviewRefs(items);
    scheduleStartupAppUpdateCheck();
    startConfigBackup();
    void requestPersistentStorage();
    void warnIfStorageLow(get().pushToast, { force: true });
  },

  activateMaskTool: async () => {
    const state = get();
    if (!state.currentImage) return false;
    if (state.provider === "google" || state.provider === "grok") {
      state.pushToast(`${state.provider === "google" ? "Google Interactions" : "Grok Imagine"} 不支持 OpenAI 蒙版参数`, "warn");
      return false;
    }
    if (batchProcessEnabledFor(state)) {
      state.pushToast("请先关闭批量目录处理，再编辑单张图片蒙版", "warn");
      return false;
    }

    let targetItem = await materializeHistoryItem(state.currentImage).catch(() => null);
    targetItem = await ensureFullHistoryItem(targetItem).catch(() => null);
    if (!targetItem?.savedPath) {
      state.pushToast("当前画布图无法作为蒙版目标，请先将图片保存或重新导入", "error");
      return false;
    }
    if (!targetItem.previewUrl && !targetItem.previewBlob && !targetItem.imageB64) {
      const ref = await RegisterImportedImageAsset(targetItem.savedPath).catch(() => null);
      if (ref) targetItem = withMediaAssetRef(targetItem, ref);
    }

    const targetPath = targetItem.savedPath;
    if (!targetPath) return false;
    const existingSources = get().sources;
    const existingTarget = existingSources.find((source) => source.path === targetPath);
    const targetSource: SourceImage = existingTarget ?? {
      path: targetPath,
      name: targetPath.split(/[\\/]/).pop() ?? "mask-source.png",
      size: 0,
      imageBlob: targetItem.previewUrl ? null : (targetItem.previewBlob ?? targetItem.imageBlob ?? null),
      imageB64: targetItem.previewUrl ? undefined : targetItem.imageB64,
      previewUrl: targetItem.previewUrl,
      previewWidth: targetItem.previewWidth,
      previewHeight: targetItem.previewHeight,
    };
    const targetChanged = !!get().maskTargetPath && get().maskTargetPath !== targetPath;
    set({
      mode: "edit",
      editSourceMode: "manual",
      currentImage: targetItem,
      resultGridOpen: false,
      tool: "mask",
      sources: [targetSource, ...existingSources.filter((source) => source.path !== targetPath)],
      maskTargetPath: targetPath,
      maskVisible: true,
      ...(targetChanged ? {
        maskDataURL: null,
        strokes: [],
        undoStack: [],
        redoStack: [],
      } : {}),
    });
    if (targetChanged) get().pushToast("已切换蒙版目标并清空旧蒙版", "info");
    return true;
  },

  importMaskImage: async () => {
    try {
      if (!await get().activateMaskTool()) return;
      const res = await OpenMaskImageDialog();
      if (!res?.path) return;
      const b64 = res.imageB64;
      if (!b64) throw new Error("未读取到图片内容");
      const beforeStrokes = get().strokes;
      const beforeMaskDataURL = get().maskDataURL;
      const nextMaskDataURL = await normalizeImportedMaskDataURL(tempDataURLFromB64(b64));
      if (!nextMaskDataURL) throw new Error("蒙版未包含可编辑区域");
      const entry: UndoEntry = {
        label: "import-mask",
        undo: () => ({ strokes: beforeStrokes, maskDataURL: beforeMaskDataURL }),
        redo: () => ({ strokes: [], maskDataURL: nextMaskDataURL }),
      };
      set({
        tool: "mask",
        strokes: [],
        maskDataURL: nextMaskDataURL,
        maskVisible: true,
        undoStack: [...get().undoStack, entry],
        redoStack: [],
        errorMessage: null,
        errorCanRetry: false,
        errorRawPath: null,
      });
      get().pushToast("已导入蒙版图片", "success");
    } catch (error: any) {
      set({ errorMessage: `导入蒙版失败:${error?.message ?? error}`, errorCanRetry: false, errorRawPath: null });
    }
  },

  setMaskDataURL: (v) => set({ maskDataURL: v }),

  pushStroke: (stroke) => {
    const before = get().strokes;
    const after = [...before, stroke];
    const entry: UndoEntry = {
      label: "stroke",
      undo: (s) => ({ strokes: s.strokes.slice(0, -1) }),
      redo: () => ({ strokes: [...get().strokes, stroke] }),
    };
    set({
      strokes: after,
      maskTargetPath: get().maskTargetPath || get().currentImage?.savedPath || get().sources[0]?.path || null,
      maskVisible: true,
      undoStack: [...get().undoStack, entry],
      redoStack: [],
    });
  },

  fillMask: async () => {
    if (!await get().activateMaskTool()) return;
    const dimensions = await resolveMaskTargetDimensions(get());
    if (!dimensions) {
      get().pushToast("无法读取蒙版目标图尺寸", "error");
      return;
    }
    const beforeStrokes = get().strokes;
    const beforeMaskDataURL = get().maskDataURL;
    const nextMaskDataURL = await createFullEditableMaskDataURL(dimensions);
    const entry: UndoEntry = {
      label: "fill-mask",
      undo: () => ({ strokes: beforeStrokes, maskDataURL: beforeMaskDataURL }),
      redo: () => ({ strokes: [], maskDataURL: nextMaskDataURL }),
    };
    set({
      strokes: [],
      maskDataURL: nextMaskDataURL,
      maskVisible: true,
      undoStack: [...get().undoStack, entry],
      redoStack: [],
    });
    get().pushToast("已全选可编辑区域", "success");
  },

  invertMask: async () => {
    if (!await get().activateMaskTool()) return;
    const dimensions = await resolveMaskTargetDimensions(get());
    if (!dimensions) {
      get().pushToast("无法读取蒙版目标图尺寸", "error");
      return;
    }
    const beforeStrokes = get().strokes;
    const beforeMaskDataURL = get().maskDataURL;
    const nextMaskDataURL = await renderMaskPNGDataURL({
      dimensions,
      baseMaskDataURL: beforeMaskDataURL,
      strokes: beforeStrokes,
      invert: true,
      allowEmpty: true,
    });
    if (!nextMaskDataURL) {
      get().pushToast("无法反选当前蒙版", "error");
      return;
    }
    const entry: UndoEntry = {
      label: "invert-mask",
      undo: () => ({ strokes: beforeStrokes, maskDataURL: beforeMaskDataURL }),
      redo: () => ({ strokes: [], maskDataURL: nextMaskDataURL }),
    };
    set({
      strokes: [],
      maskDataURL: nextMaskDataURL,
      maskVisible: true,
      undoStack: [...get().undoStack, entry],
      redoStack: [],
    });
    get().pushToast("已反选蒙版", "success");
  },

  resetMask: () => {
    const before = get().strokes;
    const beforeMaskDataURL = get().maskDataURL;
    const beforeMaskTargetPath = get().maskTargetPath;
    if (before.length === 0 && !beforeMaskDataURL) return;
    const entry: UndoEntry = {
      label: "clear-mask",
      undo: () => ({ strokes: before, maskDataURL: beforeMaskDataURL, maskTargetPath: beforeMaskTargetPath }),
      redo: () => ({ strokes: [], maskDataURL: null, maskTargetPath: null }),
    };
    set({
      strokes: [],
      maskDataURL: null,
      maskTargetPath: null,
      undoStack: [...get().undoStack, entry],
      redoStack: [],
    });
  },

  addAnnotation: (a) => {
    const entry: UndoEntry = {
      label: "annotation",
      undo: (s) => ({ annotations: s.annotations.filter((x) => x.id !== a.id) }),
      redo: () => ({ annotations: [...get().annotations, a] }),
    };
    set({
      annotations: [...get().annotations, a],
      undoStack: [...get().undoStack, entry],
      redoStack: [],
    });
  },

  removeAnnotation: (id) => {
    const target = get().annotations.find((a) => a.id === id);
    if (!target) return;
    const entry: UndoEntry = {
      label: "remove-annotation",
      undo: (s) => ({ annotations: [...s.annotations, target] }),
      redo: () => ({ annotations: get().annotations.filter((x) => x.id !== id) }),
    };
    set({
      annotations: get().annotations.filter((a) => a.id !== id),
      selectedAnnotationId: get().selectedAnnotationId === id ? null : get().selectedAnnotationId,
      undoStack: [...get().undoStack, entry],
      redoStack: [],
    });
  },

  updateAnnotation: (id, patch) => {
    set({
      annotations: get().annotations.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    });
  },

  clearAnnotations: () => {
    const before = get().annotations;
    if (before.length === 0) return;
    const entry: UndoEntry = {
      label: "clear-annotations",
      undo: () => ({ annotations: before }),
      redo: () => ({ annotations: [] }),
    };
    set({
      annotations: [],
      undoStack: [...get().undoStack, entry],
      redoStack: [],
    });
  },

  undo: () => {
    const stack = get().undoStack;
    if (stack.length === 0) return;
    const entry = stack[stack.length - 1];
    const patch = entry.undo(get());
    set({
      ...(patch as any),
      undoStack: stack.slice(0, -1),
      redoStack: [...get().redoStack, entry],
    });
  },

  redo: () => {
    const stack = get().redoStack;
    if (stack.length === 0) return;
    const entry = stack[stack.length - 1];
    const patch = entry.redo(get());
    set({
      ...(patch as any),
      redoStack: stack.slice(0, -1),
      undoStack: [...get().undoStack, entry],
    });
  },

  setCompareB: (item) => mediaActions.setCompareB(item),
  setCompareSplit: (v) => mediaActions.setCompareSplit(v),
  openResultGrid: () => mediaActions.openResultGrid(),
  closeResultGrid: () => mediaActions.closeResultGrid(),
  selectBatchResult: async (item) => mediaActions.selectBatchResult(item),
  stepBatchResult: async (delta) => mediaActions.stepBatchResult(delta),
  pushToast: (text, kind = "info", ttl = 3500, action) => mediaActions.pushToast(text, kind, ttl, action),
  dismissToast: (id) => mediaActions.dismissToast(id),
  resultDetail: null,
  openResultDetail: async (item) => mediaActions.openResultDetail(item),
  closeResultDetail: () => mediaActions.closeResultDetail(),
  materializeCurrentImage: async (item) => mediaActions.materializeCurrentImage(item),
  loadMoreHistory: async () => {
    if (deferredHistoryLoadPromise) return deferredHistoryLoadPromise;
    if (!get().historyHasMore || get().historyLoading) return;
    set({ historyLoading: true });
    deferredHistoryLoadPromise = (async () => {
      try {
        const nextPage = await loadHistoryPage({
          cursor: get().historyCursor,
          limit: INITIAL_HISTORY_LOAD,
        });
        const merged = mergeHistoryItems([...get().history, ...nextPage.items]);
        set({
          history: merged,
          historyHasMore: !!nextPage.nextCursor,
          historyCursor: nextPage.nextCursor,
        });
        void backfillHistoryPreviewRefs(nextPage.items);
      } catch (error) {
        if (typeof console !== "undefined") console.warn("load more history failed", error);
      } finally {
        deferredHistoryLoadPromise = null;
        set({ historyLoading: false });
      }
    })();
    return deferredHistoryLoadPromise;
  },
  setHistoryRailCollapsed: (collapsed) => {
    mediaActions.setHistoryRailCollapsed(collapsed);
  },
  openHistoryTimeline: () => {
    mediaActions.openHistoryTimeline();
  },
  closeHistoryTimeline: () => mediaActions.closeHistoryTimeline(),
  openUpstreamStats: () => set({ upstreamStatsOpen: true }),
  closeUpstreamStats: () => set({ upstreamStatsOpen: false }),
  pruneHistoryOlderThanDays: async (days) => mediaActions.pruneHistoryOlderThanDays(days),
  rotateCurrent: async (degrees) => mediaActions.rotateCurrent(degrees),
  flipCurrent: async (horizontal) => mediaActions.flipCurrent(horizontal),
  cropToRect: async (x, y, w, h) => mediaActions.cropToRect(x, y, w, h),
  savePreset: (name, profileId) => mediaActions.savePreset(name, profileId),
  overwritePreset: (id, profileId) => mediaActions.overwritePreset(id, profileId),
  updatePreset: (id, patch) => mediaActions.updatePreset(id, patch),
  applyPreset: (id) => mediaActions.applyPreset(id),
  deletePreset: (id) => mediaActions.deletePreset(id),
  exportHistory: async () => mediaActions.exportHistory(),

  setTheme: (t) => {
    set({ theme: t });
    try { localStorage.setItem("gptcodex.theme", t); } catch {}
    applyTheme(t);
  },

  setFontScale: (v) => {
    set({ fontScale: v });
    try { localStorage.setItem("gptcodex.fontScale", String(v)); } catch {}
    document.documentElement.style.setProperty("--font-scale", String(v));
  },

  setProxyConfig: (mode, url) => {
    const normalizedMode = normalizeProxyMode(mode);
    const nextURL = (url ?? get().proxyURL).trim();
    set({ proxyMode: normalizedMode, proxyURL: nextURL });
    persistProxyConfig(normalizedMode, nextURL);
  },

  testAPIKey: async (profileId?: string) => {
    const s = get();
    if (s.isTestingKey) return;
    // Buttons sometimes pass their click event straight through; only a
    // string names a profile. Testing a profile never changes which profile
    // generates or which one optimizes: the roles stay as the user set them.
    const targetId = typeof profileId === "string" && profileId ? profileId : s.activeProfileId;
    const profile = s.profiles.find((item) => item.id === targetId);
    const testingActive = !profile || profile.id === s.activeProfileId;
    // Busy before the keyring read below, so a second click cannot start a
    // second test while the key loads.
    set({ isTestingKey: true });
    const apiKey = testingActive
      ? s.apiKey.trim()
      : (await GetStoredAPIKey(keyringUserFor(profile.id)).catch(() => "")).trim();
    const baseURL = testingActive ? s.baseURL : profile.baseURL;
    if (!apiKey) {
      set({ isTestingKey: false });
      s.pushToast("先填入 API Key", "warn");
      return;
    }
    if (!baseURL.trim()) {
      set({ isTestingKey: false });
      s.pushToast("先在「上游配置」里填入中转站地址", "warn", 5000);
      return;
    }
    const label = profile?.name.trim() ? `「${profile.name.trim()}」` : "";
    const progressText = `正在测试${label}连接...`;
    s.pushToast(progressText, "info", 8000);
    // The result replaces the progress note instead of stacking under it.
    const finish = () => {
      set({ isTestingKey: false });
      const progress = get().toasts.find((toast) => toast.text === progressText);
      if (progress) get().dismissToast(progress.id);
    };
    try {
      const result = await probeCurrentUpstream(
        cleanBaseURL(baseURL),
        apiKey,
        s.proxyMode,
        s.proxyURL,
        testingActive ? s.apiMode : profile.apiMode,
        testingActive ? s.responsesTransport : (profile.responsesTransport ?? "sse"),
        profile?.allowInsecureConnection === true,
        undefined,
        profile?.provider ?? "openai",
        profile?.customHeaders,
      );
      finish();
      if (result.responsesTransport === "websocket" && result.responsesTransportOK === false) {
        s.pushToast(`${label}基础连接 OK，但 Responses WebSocket 不可用:${result.responsesTransportError || "未返回具体原因"}`, "warn", 7000);
      } else if (result.responsesTransport === "websocket") {
        s.pushToast(`${label}连接 OK · /v1/models 可访问，Responses WebSocket 可用`, "success");
      } else {
        s.pushToast(`${label}连接 OK · 上游 models 列表可访问`, "success");
      }
    } catch (e: any) {
      finish();
      const message = String(e?.message ?? e);
      const info = describeUpstreamError(message);
      if (!info) {
        s.pushToast(`${label}连接失败:${message}`, "error", 6000);
        return;
      }
      // The cause and what to do, with the upstream's own words one click away.
      s.pushToast(`${label}连接失败:${upstreamErrorHeadline(info)}。${info.hint}`, "error", 12000, {
        label: "原始报错",
        onClick: () => get().showRawError({ text: message }),
      });
    }
  },

  optimizePrompt: async () => {
    const s = get();
    if (s.isRunning || s.isOptimizingPrompt || s.isInferringPrompt || s.isTranslatingPrompt) return;
    const aiProfile = pickAIProfile(s.profiles, s.aiProfileId, s.activeProfileId);
    if (!aiProfile) {
      s.pushToast(aiChannelUnavailableReason(describeAIChannel(s.profiles, s.aiProfileId, s.activeProfileId)) || "还没有可用的 AI 渠道", "warn", 6000);
      return;
    }
    if (aiProfile.allowInsecureConnection && s.kernelRuntimeMode === "remote" && !readRuntimePlatformState().isAndroid) {
      s.pushToast("允许不安全连接的 AI 渠道需要桌面本地内核", "warn", 5000);
      return;
    }
    const apiKey = (await GetStoredAPIKey(keyringUserFor(aiProfile.id)).catch(() => "")).trim();
    const baseURL = cleanBaseURL(aiProfile.baseURL);
    if (!apiKey) {
      s.pushToast(`AI 渠道「${aiProfile.name}」缺少 API Key`, "warn", 5000);
      return;
    }
    if (!baseURL) {
      s.pushToast(`AI 渠道「${aiProfile.name}」缺少 BASE_URL`, "warn", 5000);
      return;
    }
    if (!s.prompt.trim()) {
      s.pushToast("先输入 prompt", "warn");
      return;
    }
    const sourcePaths = s.mode === "edit"
      ? s.sources.map((src) => src.path).filter(Boolean)
      : [];
    if (s.mode === "edit" && sourcePaths.length === 0 && s.currentImage?.savedPath) {
      sourcePaths.push(s.currentImage.savedPath);
    }
    set({ isOptimizingPrompt: true, errorMessage: null, errorCanRetry: false, errorRawPath: null });
    try {
      const optimized = await wailsOptimizePrompt({
        apiKey,
        prompt: s.prompt,
        mode: s.mode,
        baseURL,
        textModelID: aiProfile.textModelID.trim(),
        proxyMode: s.proxyMode,
        proxyURL: s.proxyURL,
        customHeaders: aiProfile.customHeaders,
        allowInsecureConnection: aiProfile.allowInsecureConnection === true,
        imagePaths: sourcePaths,
        imagePath: "",
        sourceImages: s.mode === "edit" ? s.sources : undefined,
      } satisfies PromptOptimizeRequest);
      const trimmed = optimized.trim();
      if (!trimmed) throw new Error("上游没有返回可用的优化结果");
      set({ prompt: trimmed });
      s.pushToast(`已通过「${aiProfile.name}」优化提示词`, "success");
    } catch (e: any) {
      const msg = `优化失败:${e?.message ?? e}`;
      set({ errorMessage: msg, errorCanRetry: false, errorRawPath: null });
      s.pushToast(msg, "error", 6000);
    } finally {
      set({ isOptimizingPrompt: false });
    }
  },

  // 一键直译：方向按汉字占比自动判断，只翻译不扩写。译完把原文记在
  // promptTranslation 里，输入框还是译文时就能「切回原文」。
  translatePrompt: async () => {
    const s = get();
    if (s.isRunning || s.isOptimizingPrompt || s.isInferringPrompt || s.isTranslatingPrompt) return;
    const aiProfile = pickAIProfile(s.profiles, s.aiProfileId, s.activeProfileId);
    if (!aiProfile) {
      s.pushToast(aiChannelUnavailableReason(describeAIChannel(s.profiles, s.aiProfileId, s.activeProfileId)) || "还没有可用的 AI 渠道", "warn", 6000);
      return;
    }
    if (aiProfile.allowInsecureConnection && s.kernelRuntimeMode === "remote" && !readRuntimePlatformState().isAndroid) {
      s.pushToast("允许不安全连接的 AI 渠道需要桌面本地内核", "warn", 5000);
      return;
    }
    const original = s.prompt;
    if (!original.trim()) {
      s.pushToast("先输入 prompt", "warn");
      return;
    }
    const apiKey = (await GetStoredAPIKey(keyringUserFor(aiProfile.id)).catch(() => "")).trim();
    const baseURL = cleanBaseURL(aiProfile.baseURL);
    if (!apiKey) {
      s.pushToast(`AI 渠道「${aiProfile.name}」缺少 API Key`, "warn", 5000);
      return;
    }
    if (!baseURL) {
      s.pushToast(`AI 渠道「${aiProfile.name}」缺少 BASE_URL`, "warn", 5000);
      return;
    }
    const target = detectTranslateTarget(original);
    set({ isTranslatingPrompt: true, errorMessage: null, errorCanRetry: false, errorRawPath: null });
    try {
      // 直译只看文字，源图一张都不发。
      const translated = await wailsOptimizePrompt({
        apiKey,
        prompt: original,
        mode: s.mode,
        baseURL,
        textModelID: aiProfile.textModelID.trim(),
        proxyMode: s.proxyMode,
        proxyURL: s.proxyURL,
        customHeaders: aiProfile.customHeaders,
        allowInsecureConnection: aiProfile.allowInsecureConnection === true,
        imagePaths: [],
        imagePath: "",
        task: "translate",
        targetLanguage: target,
      } satisfies PromptOptimizeRequest);
      const trimmed = translated.trim();
      if (!trimmed) throw new Error("上游没有返回可用的译文");
      set({ prompt: trimmed, promptTranslation: { before: original, after: trimmed } });
      s.pushToast(`已译成${translateTargetLabel(target)}`, "success");
    } catch (e: any) {
      const msg = `直译失败:${e?.message ?? e}`;
      set({ errorMessage: msg, errorCanRetry: false, errorRawPath: null });
      s.pushToast(msg, "error", 6000);
    } finally {
      set({ isTranslatingPrompt: false });
    }
  },

  restorePromptTranslation: () => {
    const s = get();
    const original = promptTranslationRevertText(s.prompt, s.promptTranslation);
    if (original === null) return;
    set({ prompt: original, promptTranslation: null });
  },

  // 一键清空。原文记在 promptBeforeClear，输入框还空着时 restoreClearedPrompt
  // 能放回去；之后一有新内容，底下的 subscribe 就把它作废。
  clearPrompt: (before) => {
    const original = before ?? get().prompt;
    set({ prompt: "", promptBeforeClear: promptToKeepOnClear(original) });
  },

  restoreClearedPrompt: () => {
    const s = get();
    const original = clearedPromptRestoreText(s.prompt, s.promptBeforeClear);
    if (original === null) return;
    set({ prompt: original, promptBeforeClear: null });
  },

  inferPromptFromCanvas: async () => {
    const s = get();
    if (s.isRunning || s.isOptimizingPrompt || s.isInferringPrompt || s.isTranslatingPrompt) return;
    if (!s.currentImage) {
      s.pushToast("画布中还没有可供反推的图片", "warn");
      return;
    }
    const aiProfile = pickAIProfile(s.profiles, s.aiProfileId, s.activeProfileId);
    if (!aiProfile) {
      s.pushToast(aiChannelUnavailableReason(describeAIChannel(s.profiles, s.aiProfileId, s.activeProfileId)) || "还没有可用的 AI 渠道", "warn", 6000);
      return;
    }
    if (aiProfile.allowInsecureConnection && s.kernelRuntimeMode === "remote" && !readRuntimePlatformState().isAndroid) {
      s.pushToast("允许不安全连接的 AI 渠道需要桌面本地内核", "warn", 5000);
      return;
    }
    const apiKey = (await GetStoredAPIKey(keyringUserFor(aiProfile.id)).catch(() => "")).trim();
    const baseURL = cleanBaseURL(aiProfile.baseURL);
    if (!apiKey || !baseURL) {
      s.pushToast(`AI 渠道「${aiProfile.name}」配置不完整`, "warn", 5000);
      return;
    }
    set({ isInferringPrompt: true, errorMessage: null, errorCanRetry: false, errorRawPath: null });
    try {
      const full = await ensureFullHistoryItem(s.currentImage);
      if (!full) throw new Error("无法读取画布图片");
      let imageB64 = full.imageB64?.trim() ?? "";
      let imageBlob = full.imageBlob ?? null;
      if (!imageB64 && full.savedPath) {
        imageB64 = await ReadImageAsBase64(full.savedPath).catch(() => "");
      }
      if (!imageB64 && !imageBlob && full.fullUrl) {
        imageBlob = await fetch(full.fullUrl).then((response) => response.ok ? response.blob() : null).catch(() => null);
      }
      if (!full.savedPath && !imageB64 && !imageBlob) {
        throw new Error("画布图片没有可读取的本地数据");
      }
      const inferred = await wailsOptimizePrompt({
        apiKey,
        prompt: "",
        mode: "describe",
        baseURL,
        textModelID: aiProfile.textModelID.trim(),
        proxyMode: s.proxyMode,
        proxyURL: s.proxyURL,
        customHeaders: aiProfile.customHeaders,
        allowInsecureConnection: aiProfile.allowInsecureConnection === true,
        imagePaths: full.savedPath ? [full.savedPath] : [],
        imagePath: "",
        sourceImages: [{
          path: full.savedPath,
          name: full.savedPath?.split(/[\\/]/).pop() ?? "canvas-image.png",
          mimeType: detectImageMimeTypeFromBase64(imageB64) || imageBlob?.type || null,
          imageB64: imageB64 || undefined,
          imageBlob,
        }],
      } satisfies PromptOptimizeRequest);
      const trimmed = inferred.trim();
      if (!trimmed) throw new Error("上游没有返回可用的反推提示词");
      set({ prompt: trimmed });
      s.pushToast(`已通过「${aiProfile.name}」反推画布提示词`, "success");
    } catch (e: any) {
      const msg = `图片反推失败:${e?.message ?? e}`;
      set({ errorMessage: msg, errorCanRetry: false, errorRawPath: null });
      s.pushToast(msg, "error", 6000);
    } finally {
      set({ isInferringPrompt: false });
    }
  },

  newWorkspace: (name) => workspaceActions.newWorkspace(name),
  switchWorkspace: (id) => {
    workspaceActions.switchWorkspace(id);
    // 切回来时接着跑这个工作区自己排着的队列（别的工作区的不动）。
    runQueue.nudgeRunQueue();
  },
  closeWorkspace: (id) => {
    if (get().workspaces.length <= 1) return workspaceActions.closeWorkspace(id);
    stopLoopRun(id);
    workspaceActions.closeWorkspace(id);
    runQueue.dropWorkspaceQueue(id);
    set((state) => {
      const promptLists = { ...state.promptLists };
      delete promptLists[id];
      return { promptLists, batchRetry: batchRetryWithout(state, id) };
    });
  },
  renameWorkspace: (id, name) => workspaceActions.renameWorkspace(id, name),

  importHistory: async () => mediaActions.importHistory(),

  addPromptTemplate: (label, text) => {
    const trimmedLabel = label.trim().slice(0, 40);
    const trimmedText = text.trim();
    if (!trimmedLabel || !trimmedText) return null;
    const next: PromptTemplate = {
      id: genId(),
      label: trimmedLabel,
      text: trimmedText,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const list = [...get().promptTemplates, next];
    persistPromptTemplates(list);
    set({ promptTemplates: list });
    return next.id;
  },

  updatePromptTemplate: (id, patch) => {
    const index = get().promptTemplates.findIndex((item) => item.id === id);
    if (index < 0) return false;
    const current = get().promptTemplates[index];
    const label = patch.label !== undefined ? patch.label.trim().slice(0, 40) : current.label;
    const text = patch.text !== undefined ? patch.text.trim() : current.text;
    if (!label || !text) return false;
    const list = get().promptTemplates.map((item, itemIndex) => itemIndex === index ? {
      ...item,
      label,
      text,
      updatedAt: Date.now(),
    } : item);
    persistPromptTemplates(list);
    set({ promptTemplates: list });
    return true;
  },

  deletePromptTemplate: (id) => {
    const list = get().promptTemplates.filter((item) => item.id !== id);
    if (list.length === get().promptTemplates.length) return;
    persistPromptTemplates(list);
    set({ promptTemplates: list });
  },

  retryLast: async () => {
    const s = get();
    if (!s.lastPayload || s.isRunning) return;
    set({ errorMessage: null, errorCanRetry: false, errorRawPath: null });
    // Re-invoke submit, which will rebuild the payload from current state.
    // (We don't reuse lastPayload verbatim so any tweaks the user made
    // after the failure — different seed, different prompt — take effect.)
    await get().submit();
  },

  // 画好了、只是没存进文件夹的那几张：再存一次，不再请求上游。
  retryBatchSaves: async () => {
    const workspaceId = get().activeWorkspaceId;
    const pending = get().batchRetry[workspaceId]?.resave ?? [];
    if (!pending.length || get().isRunning) return;
    const failed: BatchRetryState["resave"] = [];
    for (const entry of pending) {
      try {
        await SaveBatchOutput(entry.item.savedPath ?? "", entry.sourcePath, entry.outputDir, entry.outputNamePrefix);
        set((state) => ({
          runSlots: patchRunSlotFailures(state.runSlots, workspaceId, entry.slotIndex, null),
          batchResults: state.activeWorkspaceId === workspaceId && !state.batchResults.some((item) => item.id === entry.item.id)
            ? [...state.batchResults, entry.item]
            : state.batchResults,
        }));
      } catch (error: any) {
        failed.push(entry);
        set((state) => ({
          runSlots: patchRunSlotFailures(state.runSlots, workspaceId, entry.slotIndex,
            `${entry.sourcePath.split(/[\\/]/).pop() ?? entry.sourcePath} · 批处理保存失败：${error?.message ?? error}`),
        }));
      }
    }
    set((state) => ({
      batchRetry: {
        ...state.batchRetry,
        [workspaceId]: { regenerate: state.batchRetry[workspaceId]?.regenerate ?? [], resave: failed },
      },
    }));
    const saved = pending.length - failed.length;
    get().pushToast(
      failed.length ? `已保存 ${saved} 张，还有 ${failed.length} 张没存进去` : `已保存 ${saved} 张`,
      failed.length ? "warn" : "success",
      6000,
    );
  },

  importImageFile: async (file) => imageActions.importImageFile(file),

  // 对比出图、改图辅助和扩图的动作，各在自己的模块里。
  ...compareActions,
  ...workflowActions,
  ...outpaintActions,
}));

// Fire one job (concurrent member of a batch). Registers its own EventsOn
// callbacks; updates store.runningJobs / jobsCompleted as the run progresses.
// `snapshot` is the store state at submit time — captures size/quality/sources
// so per-job result writes still see the originating context.
async function launchOneJob(
  mode: string,
  payload: RuntimeGenerateOptions,
  snapshot: JobSnapshot,
  hooks: LaunchOneJobHooks = {},
): Promise<void> {
  const store = useStudioStore;
  const batch = snapshot.batchProcessLink;
  const listJob = snapshot.promptListIndex !== undefined;
  const recordFailure = (message: string) => {
    // 批处理主动停止时已经移除监听和任务标记。仍在运行的任务即使文件名
    // 或服务端错误里有 canceled，也要按失败计入汇总。
    if (!batch && !listJob && CANCELLED_JOB_MESSAGE.test(message)) return;
    const reason = snapshot.promptListIndex !== undefined
      ? `第 ${snapshot.promptListIndex + 1} 条 · ${message}`
      : batch ? `${snapshot.sources[0]?.name ?? batch.sourcePath} · ${message}` : message;
    recordRunSlotFailure(snapshot.workspaceId, snapshot.previewSlotIndex, reason);
  };
  const notifyFailure = (message: string) => {
    if (batch || listJob) return;
    if (!snapshot.failureAlert(message)) return;
    const state = store.getState();
    // A recognized upstream error reads as its cause ("API Key 无效（HTTP 401）");
    // the error notice keeps the raw text and the raw response.
    const info = describeUpstreamError(message);
    const headline = info ? upstreamErrorHeadline(info) : message;
    // The Android chat shows the failure on its own turn card.
    if (!snapshot.chat) state.pushToast(`生成失败:${headline}`, "error", 8000);
    void playCompletionSound(state.completionSound).catch(() => undefined);
    if (state.completionNotification.enabled && typeof document !== "undefined"
        && document.visibilityState !== "visible") {
      showSystemNotification("Image Studio · 生成失败", info ? `${headline}\n${info.hint}` : message);
    }
  };
  const jobId = cryptoIDFallback();
  const isActive = () => !!store.getState().runningJobMeta[jobId];
  // 记下这次生图发往上游的每个请求（含自动重试和备用上游），给上游统计用。
  const runTracker = createUpstreamRunTracker({
    jobId,
    primary: snapshot.upstream.primary,
    fallback: snapshot.upstream.fallback,
    mode: mode === "edit" ? "edit" : "generate",
    size: String(payload.size || snapshot.size || ""),
    quality: String(payload.quality || snapshot.quality || ""),
  });
  const saveUpstreamRuns = (runs: UpstreamRun[]) => {
    if (runs.length > 0) void recordUpstreamRuns(runs);
  };
  let offProgress = () => {};
  let offLog = () => {};
  let offPreview = () => {};
  let offResult = () => {};
  let offError = () => {};
  function publishStatus(patch: WorkspacePatch) {
    // Cancellation can unregister the event handlers while a timer is pending.
    if (!store.getState().runningJobMeta[jobId]) return;
    store.setState((state) => ({
      workspaces: patchWorkspaceRuntime(state.workspaces, snapshot.workspaceId, patch),
      ...(state.activeWorkspaceId === snapshot.workspaceId ? activeRuntimePatch(patch) : {}),
    } as Partial<StudioState>));
  }
  const updates = snapshot.chat ? streamUpdates(publishStatus) : undefined;
  const status = updates?.push ?? publishStatus;
  const cleanup = () => { updates?.flush(); offProgress(); offLog(); offPreview(); offResult(); offError(); };
  let settled = false;
  const settle = (status: "success" | "error") => {
    if (settled) return;
    settled = true;
    hooks.onSettled?.(status);
  };
  try {
    store.setState((state) => {
      const runtime = workspaceRuntimeFromState(state, snapshot.workspaceId);
      const runningJobs = runtime.runningJobs.includes(jobId)
        ? runtime.runningJobs
        : [...runtime.runningJobs, jobId];
      const patch: WorkspacePatch = { runningJobs };
      const slots = state.runSlots[snapshot.workspaceId];
      const runSlots = (batch || listJob) && slots && snapshot.batchIndex >= slots.count
        ? { ...state.runSlots, [snapshot.workspaceId]: { ...slots, count: snapshot.batchIndex + 1 } }
        : state.runSlots;
      return {
        runSlots,
        runningJobMeta: {
          ...state.runningJobMeta,
          [jobId]: { workspaceId: snapshot.workspaceId, apiMode: snapshot.apiMode },
        },
        workspaces: patchWorkspaceRuntime(state.workspaces, snapshot.workspaceId, patch),
        ...(state.activeWorkspaceId === snapshot.workspaceId ? activeRuntimePatch(patch) : {}),
      } as Partial<StudioState>;
    });

    const removeFromRunning = () => {
      let completed = 0;
      let total = 0;
      store.setState((state) => {
        const runtime = workspaceRuntimeFromState(state, snapshot.workspaceId);
        const completion = completeWorkspaceJob(runtime, jobId);
        const remaining = completion.runningJobs;
        const prunedPreview = removeStreamPreview(runtime.streamPreviews, jobId);
        completed = completion.completed;
        total = completion.total;
        const patch: WorkspacePatch = {
          runningJobs: remaining,
          jobsCompleted: completed,
          jobsTotal: completion.jobsTotal,
          progress: remaining.length === 0 ? null : runtime.progress,
          streamPreview: remaining.length === 0 ? null : prunedPreview.streamPreview,
          streamPreviews: remaining.length === 0 ? {} : prunedPreview.streamPreviews,
          lastLogLine: remaining.length === 0 ? "" : runtime.lastLogLine,
        };
        const nextMeta = { ...state.runningJobMeta };
        delete nextMeta[jobId];
        return {
          runningJobMeta: nextMeta,
          workspaces: patchWorkspaceRuntime(state.workspaces, snapshot.workspaceId, patch),
          ...(state.activeWorkspaceId === snapshot.workspaceId ? activeRuntimePatch(patch) : {}),
        } as Partial<StudioState>;
      });
      return { completed, total };
    };

    offProgress = EventsOn(`progress:${jobId}`, (p: ProgressInfo) => {
      status({ progress: p });
    });
    offLog = EventsOn(`log:${jobId}`, (line: string) => {
      runTracker.onLog(line);
      status({ lastLogLine: line });
    });
    if (!payload.disablePreview) {
      offPreview = EventsOn(`preview:${jobId}`, (preview: StreamPreviewPayload) => {
        runTracker.onPreview();
        store.setState((state) => (
          streamPreviewStatePatch(state, jobId, preview, {
            workspaceId: snapshot.workspaceId,
            mode: mode === "edit" ? "edit" : "generate",
            prompt: payload.prompt,
            size: snapshot.size,
            quality: snapshot.quality,
            outputFormat: snapshot.outputFormat,
            currentImage: snapshot.currentImage,
            batchIndex: snapshot.batchIndex,
            previewSlotIndex: snapshot.previewSlotIndex,
          }) ?? {}
        ));
      });
    }

    const startedAt = Date.now();
    offResult = EventsOn(`result:${jobId}`, (r: any) => {
      cleanup();
      if (!isActive()) return;
      const runs = runTracker.succeed();
      saveUpstreamRuns(runs);
      // 实际出图的渠道：主上游失败后改发备用上游时，是备用的那个。
      const fallbackTarget = runs[runs.length - 1]?.fallback === true ? snapshot.upstream.fallback : null;
      const servedBy = fallbackTarget ?? snapshot.upstream.primary;
      const servedModel = (fallbackTarget ? snapshot.upstreamModels.fallback : snapshot.upstreamModels.primary) || servedBy.model;
      let saveOnlyFailure = false;
      void (async () => {
        try {
          const elapsedSec = (Date.now() - startedAt) / 1000;
          const rd = [elapsedSec, ...store.getState().recentDurations].slice(0, 5);
          const willNotify = typeof document !== "undefined" && document.visibilityState !== "visible";
          const parentId = mode === "edit" ? (snapshot.sources[0]?.path || snapshot.currentImage?.savedPath) : undefined;
          // 这次真正发出去的全部源图和参考图，详情里要能再看到、另存。
          const sourcePaths = mode === "edit" ? cleanReferencePaths(payload.imagePaths) : [];
          const itemID = cryptoIDFallback();
          const fallbackB64 = typeof r.imageB64 === "string" ? r.imageB64 : "";
          const previewItem: HistoryItem = {
            ...(snapshot.chat ?? {}),
            id: itemID,
            imageId: r.imageId || undefined,
            previewUrl: r.previewUrl || undefined,
            thumbPath: r.thumbPath || undefined,
            previewWidth: typeof r.previewWidth === "number" ? r.previewWidth : undefined,
            previewHeight: typeof r.previewHeight === "number" ? r.previewHeight : undefined,
            imageB64: fallbackB64 || undefined,
            imageBlob: null,
            previewBlob: null,
            previewOnly: true,
            prompt: listJob ? payload.prompt : r.prompt,
            revisedPrompt: r.revisedPrompt,
            mode: r.mode as Mode,
            size: snapshot.size,
            quality: snapshot.quality,
            outputFormat: r.outputFormat === "png" || r.outputFormat === "jpeg" || r.outputFormat === "webp" || r.outputFormat === "gif" || r.outputFormat === "svg"
              ? r.outputFormat
              : snapshot.outputFormat,
            frameCount: snapshot.outputFormat === "gif" ? normalizeGIFFrameCount(payload.frameCount) : undefined,
            frameDurationMs: snapshot.outputFormat === "gif" ? normalizeGIFFrameDurationMs(payload.frameDurationMs) : undefined,
            parentId,
            createdAt: Date.now(),
            seed: payload.seed || undefined,
            negativePrompt: payload.negativePrompt || undefined,
            background: normalizeBackgroundValue(payload.background),
            outputCompression: normalizeOutputCompressionValue(payload.outputCompression),
            inputFidelity: normalizeInputFidelityValue(payload.inputFidelity),
            imageStyle: normalizeImageStyleValue(payload.imageStyle),
            moderation: payload.moderation === "auto" ? "auto" : "low",
            styleTag: snapshot.styleTag || undefined,
            batchIndex: snapshot.batchIndex,
            previewSlotIndex: snapshot.previewSlotIndex,
            elapsedSec: Number(elapsedSec.toFixed(1)),
            upstreamProfileId: servedBy.profileId || undefined,
            upstreamName: servedBy.profileName || undefined,
            upstreamModel: servedModel || undefined,
            sourcePaths: sourcePaths.length > 0 ? sourcePaths : undefined,
            savedPath: r.savedPath,
            rawPath: r.rawPath,
          };
          const activeItem: HistoryItem = {
            ...previewItem,
            fullUrl: r.fullUrl || (r.imageId ? `/media/full/${r.imageId}` : undefined),
            previewOnly: false,
          };
          const historyItem: HistoryItem = {
            ...previewItem,
            // The web kernel registers the original bytes under a transient memory URL.
            previewOnly: !(fallbackB64 && r.savedPath?.startsWith("memory://image/")),
          };
          const persist = async () => {
            // 历史没存进去不影响这次出图，图照常显示；提醒一下，顺便查查磁盘空间。
            const historySaved = await persistHistoryItem(historyItem).then(() => true, (error: any) => {
              if (!batch || isActive()) store.getState().pushToast(`这张图的历史记录没能保存:${error?.message ?? error}`, "warn", 10000);
              return false;
            });
            if (!batch || isActive()) void warnIfStorageLow(store.getState().pushToast, { force: !historySaved });
          };
          if (batch || listJob) {
            // 保留运行标记直到历史和目标文件都落盘。取消或关标签页后不再继续。
            await persist();
            if (!isActive()) return;
          }
          if (batch) {
            try {
              await SaveBatchOutput(historyItem.savedPath ?? "", batch.sourcePath, batch.outputDir, batch.outputNamePrefix);
            } catch (error: any) {
              if (!isActive()) return;
              // 上游已出图，额外保存失败时仍可从历史找回。只是没存进文件夹，
              // 不能当成出图失败去重画（那会再花一次钱），记下来让用户「再存一次」。
              store.setState((state) => ({ history: mergeHistoryItems([historyItem, ...state.history]) }));
              noteBatchRetry(snapshot.workspaceId, {
                resave: [{ item: historyItem, slotIndex: snapshot.previewSlotIndex ?? snapshot.batchIndex, ...batch }],
              });
              saveOnlyFailure = true;
              throw new Error(`批处理保存失败：${error?.message ?? error}`);
            }
            if (!isActive()) return;
          }
          const { completed: completedNow, total: totalNow } = removeFromRunning();
          const currentItem = totalNow > 1 ? historyItem : activeItem;
          const trimmed = mergeHistoryItems([historyItem, ...store.getState().history]);
          store.setState((state) => {
            const workspace = state.workspaces.find((w) => w.id === snapshot.workspaceId);
            const existingBatchIDs = state.activeWorkspaceId === snapshot.workspaceId
              ? state.batchResults.map((b) => b.id)
              : workspace?.batchResultIds ?? [];
            const gridWasOpen = state.activeWorkspaceId === snapshot.workspaceId
              ? state.resultGridOpen
              : workspace?.resultGridOpen ?? false;
            const nextBatchIDs = existingBatchIDs.includes(historyItem.id)
              ? existingBatchIDs
              : [...existingBatchIDs, historyItem.id];
            const nextGridOpen = gridWasOpen;
            const batchResults = state.activeWorkspaceId === snapshot.workspaceId
              ? [...state.batchResults, historyItem]
              : state.batchResults;
            return {
              history: trimmed,
              recentDurations: rd,
              workspaces: patchWorkspaceRuntime(state.workspaces, snapshot.workspaceId, {
                currentImageId: historyItem.id,
                batchResultIds: nextBatchIDs,
                resultGridOpen: nextGridOpen,
              }),
              ...(state.activeWorkspaceId === snapshot.workspaceId
                ? {
                    currentImage: currentItem,
                    batchResults,
                    resultGridOpen: nextGridOpen,
                    maskDataURL: null,
                    annotations: [],
                    tool: "pan",
                  }
                : {}),
            } as Partial<StudioState>;
          });
          if (!batch && !listJob) await persist();
          const loopMode = snapshot.loopGeneration.enabled;
          const isFinalLoopResult = loopMode && completedNow === totalNow;
          const shouldPlaySound = shouldPlayCompletionSound({
            config: store.getState().completionSound,
            completedNow,
            totalNow,
          });
          const shouldNotifyCompletion = shouldSendCompletionNotification({
            config: store.getState().completionNotification,
            completedNow,
            totalNow,
            windowHidden: willNotify,
          });
          if (shouldPlaySound) {
            void playCompletionSound(store.getState().completionSound);
          }
          if (shouldNotifyCompletion && (!loopMode || isFinalLoopResult)) {
            const notificationBody = (r.revisedPrompt ?? r.prompt ?? payload.prompt ?? "").trim()
              || (historyItem.mode === "edit" ? "图片编辑任务已完成" : "图片生成任务已完成");
            showSystemNotification("Image Studio · 已完成", notificationBody, () => {
              store.getState().openResultDetail(historyItem);
            });
          }
          if (listJob) {
            maybeEnqueueBatchSavePrompt(store, snapshot.workspaceId, completedNow, totalNow);
          } else if (!loopMode && !batch) {
            store.getState().pushToast(
              totalNow > 1
                ? `已完成 (${completedNow}/${totalNow}) · ${elapsedSec.toFixed(0)}s`
                : `已${historyItem.mode === "edit" ? "编辑" : "生成"} · ${elapsedSec.toFixed(0)}s`,
              "success",
              6000,
              { label: "查看详情", onClick: () => store.getState().openResultDetail(historyItem) },
            );
            if (totalNow <= 1) {
              store.getState().enqueueSavePrompt({ kind: "single", item: historyItem });
            }
            maybeEnqueueBatchSavePrompt(store, snapshot.workspaceId, completedNow, totalNow);
          } else if (isFinalLoopResult) {
            store.getState().pushToast(
              `循环出图完成 · ${completedNow} 张`,
              "success",
              6000,
              { label: "查看详情", onClick: () => store.getState().openResultDetail(historyItem) },
            );
          }
          settle("success");
          if (loopMode && snapshot.loopGeneration.autoSave && snapshot.loopGeneration.autoSaveDir.trim()) {
            void saveHistoryItemToDirectory(historyItem, snapshot.loopGeneration.autoSaveDir).catch((error: any) => {
              store.getState().pushToast(`自动另存为失败:${error?.message ?? error}`, "warn", 6000);
            });
          }
          // 首次成功生图 → 延迟 2s 弹 GitHub Star 引导。localStorage 标志一旦
          // 写入就再也不弹(无论用户点 star 还是关闭)。延迟是为了让用户先看
          // 到图,然后再被礼貌打扰。
          try {
            if (!isMac
                && localStorage.getItem("gptcodex.starPrompted") !== "1"
                && !store.getState().starPromptOpen) {
              setTimeout(() => {
                const snapshot = store.getState();
                const overlayBusy =
                  snapshot.upstreamModalOpen ||
                  snapshot.resultDetail !== null ||
                  document.querySelector('[role="dialog"]') !== null;
                if (!overlayBusy && localStorage.getItem("gptcodex.starPrompted") !== "1") {
                  store.setState({ starPromptOpen: true, starPromptSource: "auto" });
                }
              }, 3500);
            }
          } catch { /* localStorage 不可用 → 静默跳过 */ }
        } catch (err: any) {
          notifyFailure(`处理结果失败:${err?.message ?? err}`);
          recordFailure(`处理结果失败:${err?.message ?? err}`);
          if (batch && !saveOnlyFailure && snapshot.sources[0]) {
            noteBatchRetry(snapshot.workspaceId, { regenerate: [snapshot.sources[0] as BatchProcessSourceImage] });
          }
          const patch: WorkspacePatch = {
            errorMessage: `处理结果失败:${err?.message ?? err}`,
            // 批处理的错误条不走「用同一套参数再发一次」：那会把整批重画一遍。
            errorCanRetry: !batch && !listJob,
            errorRawPath: null,
          };
          store.setState((state) => ({
            workspaces: patchWorkspaceRuntime(state.workspaces, snapshot.workspaceId, patch),
            ...(state.activeWorkspaceId === snapshot.workspaceId ? activeRuntimePatch(patch) : {}),
          } as Partial<StudioState>));
          const { completed: completedNow, total: totalNow } = removeFromRunning();
          if (!batch) maybeEnqueueBatchSavePrompt(store, snapshot.workspaceId, completedNow, totalNow);
          settle("error");
        }
      })();
    });
    offError = EventsOn(`error:${jobId}`, (e: { message: string; rawPath?: string }) => {
      cleanup();
      if (!isActive()) return;
      saveUpstreamRuns(runTracker.fail(e?.message ?? ""));
      notifyFailure(e?.message ?? "未知错误");
      // 这一路失败了:在它的格子上留一条原因,网格照常保持原来的形状。
      recordFailure(e?.message ?? "未知错误");
      if (batch && snapshot.sources[0]) {
        noteBatchRetry(snapshot.workspaceId, { regenerate: [snapshot.sources[0] as BatchProcessSourceImage] });
      }
      store.setState((state) => {
        const runtime = workspaceRuntimeFromState(state, snapshot.workspaceId);
        const prunedPreview = removeStreamPreview(runtime.streamPreviews, jobId);
        const patch: WorkspacePatch = {
          errorMessage: e?.message ?? "未知错误",
          errorCanRetry: !batch && !listJob,
          errorRawPath: (typeof e?.rawPath === "string" && e.rawPath) ? e.rawPath : null,
          streamPreview: prunedPreview.streamPreview,
          streamPreviews: prunedPreview.streamPreviews,
        };
        return {
          workspaces: patchWorkspaceRuntime(state.workspaces, snapshot.workspaceId, patch),
          ...(state.activeWorkspaceId === snapshot.workspaceId
            ? {
                ...activeRuntimePatch(patch),
                currentImage: restoreCurrentImageAfterPreviewError(state, jobId, {
                  workspaceId: snapshot.workspaceId,
                  mode: mode === "edit" ? "edit" : "generate",
                  prompt: payload.prompt,
                  size: snapshot.size,
                  quality: snapshot.quality,
                  outputFormat: snapshot.outputFormat,
                  currentImage: snapshot.currentImage,
                }),
              }
            : {}),
        } as Partial<StudioState>;
      });
      const { completed: completedNow, total: totalNow } = removeFromRunning();
      if (!batch) maybeEnqueueBatchSavePrompt(store, snapshot.workspaceId, completedNow, totalNow);
      settle("error");
    });
    const started = mode === "edit"
      ? await wailsEdit({ ...payload, requestedJobId: jobId })
      : await wailsGenerate({ ...payload, requestedJobId: jobId });
    if (started.jobId && started.jobId !== jobId) {
      cleanup();
      throw new Error(`job id 不一致: expected ${jobId}, got ${started.jobId}`);
    }
  } catch (e: any) {
    cleanup();
    if (!isActive()) return;
    saveUpstreamRuns(runTracker.fail(`提交失败:${e?.message ?? e}`));
    notifyFailure(`提交失败:${e?.message ?? e}`);
    recordFailure(`提交失败:${e?.message ?? e}`);
    if (batch && snapshot.sources[0]) {
      noteBatchRetry(snapshot.workspaceId, { regenerate: [snapshot.sources[0] as BatchProcessSourceImage] });
    }
    const patch: WorkspacePatch = {
      errorMessage: `提交失败:${e?.message ?? e}`,
      errorCanRetry: !batch && !listJob,
      errorRawPath: null,
    };
    let completedNow = 0;
    let totalNow = 0;
    store.setState((state) => {
      const runtime = workspaceRuntimeFromState(state, snapshot.workspaceId);
      const completion = completeWorkspaceJob(runtime, jobId);
      completedNow = completion.completed;
      totalNow = completion.total;
      const nextMeta = { ...state.runningJobMeta };
      delete nextMeta[jobId];
      const remaining = completion.runningJobs;
      const prunedPreview = removeStreamPreview(runtime.streamPreviews, jobId);
      const nextPatch: WorkspacePatch = {
        ...patch,
        runningJobs: remaining,
        jobsTotal: completion.jobsTotal,
        jobsCompleted: completedNow,
        progress: remaining.length === 0 ? null : runtime.progress,
        streamPreview: remaining.length === 0 ? null : prunedPreview.streamPreview,
        streamPreviews: remaining.length === 0 ? {} : prunedPreview.streamPreviews,
        lastLogLine: remaining.length === 0 ? "" : runtime.lastLogLine,
      };
      return {
        runningJobMeta: nextMeta,
        workspaces: patchWorkspaceRuntime(state.workspaces, snapshot.workspaceId, nextPatch),
        ...(state.activeWorkspaceId === snapshot.workspaceId ? activeRuntimePatch(nextPatch) : {}),
      } as Partial<StudioState>;
    });
    if (!batch) maybeEnqueueBatchSavePrompt(store, snapshot.workspaceId, completedNow, totalNow);
    settle("error");
  }
}

export { tempDataURLFromB64, writeBase64ToTempFile };

let compatibilityExportEnabled = false;
const compatibilityExportChanged = createCompatibilityExportChangeDetector();

function enableCompatibilityExport() {
  const state = useStudioStore.getState();
  compatibilityExportEnabled = true;
  compatibilityExportChanged(state);
  scheduleCompatibilityExport(state);
}

// 更新检查走网络（桌面端最长 8 秒超时），不能挡在 bootstrap 里拖慢启动：
// 首屏渲染完成后再在后台检查，有新版本时再弹窗。之后每小时检查一次，
// 发现新版本只用提示条告知，不打断正在进行的工作。
const STARTUP_APP_UPDATE_CHECK_DELAY_MS = 1500;
const PERIODIC_APP_UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
let startupAppUpdateCheckScheduled = false;

function scheduleStartupAppUpdateCheck() {
  if (startupAppUpdateCheckScheduled) return;
  startupAppUpdateCheckScheduled = true;
  // 下载 / 安装进度由后端推送；上次应用内更新的结果启动后提示一次。
  appUpdateActions.watchAppUpdateStatus();
  void appUpdateActions.reportAppUpdateOutcome();
  setTimeout(() => {
    void runStartupAppUpdateCheck();
    setInterval(() => {
      void appUpdateActions.checkForAppUpdates("periodic");
    }, PERIODIC_APP_UPDATE_CHECK_INTERVAL_MS);
  }, STARTUP_APP_UPDATE_CHECK_DELAY_MS);
}

// Android 的配置备份：启动后读取备份状态、写一次当前配置，之后设置变化时自动备份。
// 都是本地文件读写，不用像检查更新那样等首屏之后。
function startConfigBackup() {
  if (canBackupConfigToDevice()) void configBackupActions.start();
}

async function runStartupAppUpdateCheck() {
  // 已跳过的版本和自动检查开关以 store 里的当前值为准（bootstrap 已从本地存储读入）。
  const { info: updateInfo, shown } = await appUpdateActions.checkForAppUpdates("startup");
  const { ignoredReleaseTag, appUpdateModalOpen } = useStudioStore.getState();
  await WriteAppUpdateProbe({
    appVersion,
    currentVersion: updateInfo?.currentVersion ?? appVersion,
    latestVersion: updateInfo?.latestVersion ?? "",
    releaseTag: updateInfo?.releaseTag ?? "",
    releaseURL: updateInfo?.releaseURL ?? "",
    ignoredReleaseTag,
    updateInfoAvailable: !!updateInfo,
    hasUpdate: updateInfo?.hasUpdate === true,
    shouldShowUpdate: shown,
    appUpdateModalOpen,
  }).catch(() => undefined);
}

useStudioStore.subscribe((state, previous) => {
  // 一轮出图跑完就接着跑队列里的下一项（失败 / 被停止时队列会停住）。
  runQueue.watchRunState(state, previous);
  // 清空后输入框又写进了新内容（不管从哪写进来的），「撤销清空」就不再给了。
  if (shouldForgetClearedPrompt(state.prompt, previous.prompt, state.promptBeforeClear)) {
    useStudioStore.setState({ promptBeforeClear: null });
  }
  if (state.batchProcess !== previous.batchProcess && state.activeWorkspaceId === previous.activeWorkspaceId) {
    rememberBatch(state.batchProcess);
  }
  if (state.frameCount !== previous.frameCount || state.frameDurationMs !== previous.frameDurationMs) {
    try {
      localStorage.setItem("gptcodex.frameCount", String(normalizeGIFFrameCount(state.frameCount)));
      localStorage.setItem("gptcodex.frameDurationMs", String(normalizeGIFFrameDurationMs(state.frameDurationMs)));
    } catch {}
  }
  if (configSnapshotInputChanged(state, previous)) configBackupActions.scheduleAutoBackup();
  if (!compatibilityExportEnabled) return;
  if (!compatibilityExportChanged(state)) return;
  scheduleCompatibilityExport(state);
});

async function resolveMaskTargetDimensions(state: StudioState): Promise<MaskDimensions | null> {
  const targetPath = state.maskTargetPath || state.sources[0]?.path || state.currentImage?.savedPath || "";
  if (targetPath) {
    const sourceB64 = await ReadImageAsBase64(targetPath).catch(() => "");
    const dimensions = await loadImageDims(sourceB64);
    if (dimensions) return dimensions;
  }

  const current = state.currentImage;
  if (!current) return null;
  if (current.imageB64) {
    const dimensions = await loadImageDims(current.imageB64);
    if (dimensions) return dimensions;
  }
  if (current.imageBlob) {
    const objectURL = URL.createObjectURL(current.imageBlob);
    try {
      const dimensions = await loadImageDimensionsFromSource(objectURL);
      if (dimensions) return dimensions;
    } finally {
      URL.revokeObjectURL(objectURL);
    }
  }
  const dimensions = await loadImageDimensionsFromSource(current.fullUrl || current.previewUrl || "");
  if (dimensions) return dimensions;
  if ((current.previewWidth ?? 0) > 0 && (current.previewHeight ?? 0) > 0) {
    return { w: current.previewWidth!, h: current.previewHeight! };
  }
  return null;
}

async function materializeHistoryItem(item: HistoryItem): Promise<HistoryItem> {
  return materializeHistoryItemRuntime(item, {
    setState: (fn) => useStudioStore.setState((state) => fn(state)),
  });
}

async function ensureFullHistoryItem(item: HistoryItem | null): Promise<HistoryItem | null> {
  return ensureFullHistoryItemRuntime(item, {
    setState: (fn) => useStudioStore.setState((state) => fn(state)),
  });
}
