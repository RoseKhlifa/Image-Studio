import type { HistoryPageCursor } from "../lib/storage";
import type { GenerateOptionsLike } from "../platform/runtime/hostTypes";
import type { SavePromptRequest } from "../lib/savePromptState";
import type { ConfigBackupState } from "../lib/configBackup";
import type { PromptTranslation, TranslateTargetLanguage } from "../lib/promptTranslate";
import type {
  Annotation,
  AppUpdateInfo,
  AppUpdateStatus,
  APIMode,
  AutoAspectResolutionPreset,
  BatchProcessConfig,
  BackgroundValue,
  BatchProcessSourceImage,
  EditSourceMode,
  HistoryItem,
  ImageStyleValue,
  InputFidelityValue,
  KernelRuntimeMode,
  LoopGenerationConfig,
  ModerationValue,
  Mode,
  OutputFormatValue,
  CustomAspectRatio,
  CompletionSoundConfig,
  CompletionNotificationConfig,
  Preset,
  ProgressInfo,
  PromptTemplate,
  ProxyMode,
  QualityValue,
  RequestPolicy,
  SizeValue,
  SourceImage,
  StreamPreview,
  StreamPreviewMap,
  SystemNotificationPermissionState,
  ThemeMode,
  Toast,
  UpstreamProfile,
  UpstreamProvider,
  Workspace,
} from "../types/domain";
import type { RunningJobMeta } from "./workspaceRuntime";
import type { RunSlotFailures } from "./runGridSlots";
import type { RunSlotCompare } from "../lib/compareRun";
import type { RunSlotVariants } from "../lib/promptVariants";
import type { SubmitInput } from "./submitInput";
import type { RunQueueState } from "./studioStore.runQueue";
import type { CompareState } from "./studioStore.compare";
import type { OutpaintState } from "./studioStore.outpaint";
import type { WorkflowState } from "./studioStore.workflow";

// 一次运行的格子布局。批处理随源图启动增加格子，其余运行开始时定下格子数，中途有任务结束也
// 不会缩小;失败的任务按格子序号记一行原因,跑完之后网格还能把它留在原位。
// 按工作区 id 存:后台标签页在跑的时候切回去也能拿到自己那一份。
// 批处理里出了问题的源图：没画出来的可以只重画这几张；画好了但没存进文件夹的
// 只需要再存一次，不用再请求上游。
export interface BatchRetryState {
  regenerate: BatchProcessSourceImage[];
  resave: Array<{
    item: HistoryItem;
    slotIndex: number;
    sourcePath: string;
    outputDir: string;
    outputNamePrefix: string;
  }>;
}

export interface RunSlotState {
  count: number;
  failures: RunSlotFailures;
  // 对比出图时每个格子是哪个渠道；普通出图没有这一项。
  compare?: RunSlotCompare;
  // 提示词变量出图时每个格子是哪种组合；没用变量时没有这一项。
  variants?: RunSlotVariants;
}

// submit 的可选参数。队列轮到某一项时用它的快照出图，并且不再问确认
// （入队时已经问过了）。
export type ChatRun = { sessionId: string; turnId: string; parentItemId?: string;
  userText?: string; agent?: import("../types/domain").AgentNote };

export interface SubmitRunOptions {
  chat?: ChatRun;
  retryPromptList?: boolean;
  // 批处理只重画这几张源图（「重试失败的 N 张」），其余设置照当前的来。
  batchSources?: BatchProcessSourceImage[];
  workspaceId?: string;
  input?: SubmitInput;
  skipConfirm?: boolean;
  // 这一轮真正起跑的那一刻调一次（起跑前被拦下或被别的一轮抢先就不调）。
  // 队列靠它才把这一项从队列里拿掉，不会丢。
  onStarted?: () => void;
}

export interface ModeConfig {
  baseURL: string;
  apiKey: string;
  textModelID: string;
  imageModelID: string;
  concurrencyLimit: number;
}

export interface PromptOptimizeRequest {
  customHeaders?: UpstreamProfile["customHeaders"];
  apiKey: string;
  prompt: string;
  mode: Mode | "describe";
  baseURL: string;
  textModelID: string;
  proxyMode: ProxyMode;
  proxyURL: string;
  allowInsecureConnection?: boolean;
  imagePaths: string[];
  imagePath: string;
  // 留空按默认的「优化」走；"translate" 是一键直译。
  task?: "optimize" | "translate";
  targetLanguage?: TranslateTargetLanguage;
  sourceImages?: Array<{
    path?: string;
    name?: string;
    mimeType?: string | null;
    imageB64?: string | null;
    imageBlob?: Blob | null;
  }>;
}

export interface Stroke {
  points: number[];
  size: number;
  erase?: boolean;
}

export interface RawErrorView {
  // The error as the app received it.
  text: string;
  // The raw response file the request wrote, when there is one.
  path?: string | null;
}

export interface UndoEntry {
  label: string;
  undo: (s: StudioState) => Partial<StudioState>;
  redo: (s: StudioState) => Partial<StudioState>;
}

// 对比出图、改图辅助（保持不变、常用参考图、场景）、扩图和生成队列各自的
// 字段和动作在自己的模块里定义（studioStore.compare / .workflow / .outpaint /
// .runQueue）。
export interface StudioState extends CompareState, WorkflowState, OutpaintState, RunQueueState {
  apiKey: string;
  mode: Mode;
  prompt: string;
  negativePrompt: string;
  size: SizeValue;
  quality: QualityValue;
  outputFormat: OutputFormatValue;
  frameCount: number;
  frameDurationMs: number;
  seed: number;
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
  kernelRuntimeMode: KernelRuntimeMode;
  baseURL: string;
  textModelID: string;
  proxyMode: ProxyMode;
  proxyURL: string;
  imageModelID: string;
  reasoningEffort: import("../types/domain").ReasoningEffortValue;
  provider: UpstreamProvider;
  apiMode: APIMode;
  responsesTransport: import("../types/domain").ResponsesTransport;
  requestPolicy: RequestPolicy;
  imagesNewAPICompat: boolean;
  noPromptRevision: boolean;
  profiles: UpstreamProfile[];
  activeProfileId: string;
  aiProfileId: string;
  sources: SourceImage[];
  // 正在拼参考板，按钮这期间不能再点。
  referenceBoardBusy: boolean;
  editSourceMode: EditSourceMode;
  editAutoAspectResolution: AutoAspectResolutionPreset;
  batchProcess: BatchProcessConfig;
  runningJobs: string[];
  jobsTotal: number;
  jobsCompleted: number;
  progress: ProgressInfo | null;
  streamPreview: StreamPreview | null;
  streamPreviews: StreamPreviewMap;
  lastLogLine: string;
  errorMessage: string | null;
  errorCanRetry: boolean;
  errorRawPath: string | null;
  isRunning: boolean;
  lastPayload: GenerateOptionsLike | null;
  runningJobMeta: Record<string, RunningJobMeta>;
  runSlots: Record<string, RunSlotState>;
  promptLists: Record<string, import("./promptList").PromptList>;
  batchRetry: Record<string, BatchRetryState>;
  currentImage: HistoryItem | null;
  history: HistoryItem[];
  historyHasMore: boolean;
  historyLoading: boolean;
  historyCursor: HistoryPageCursor | null;
  batchResults: HistoryItem[];
  resultGridOpen: boolean;
  historyRailCollapsed: boolean;
  historyTimelineOpen: boolean;
  // 上游统计弹窗（工作台）。
  upstreamStatsOpen: boolean;
  tool: "pan" | "mask" | "annotate" | "outpaint";
  brushSize: number;
  brushMode: "paint" | "erase";
  annotationKind: "rect" | "arrow" | "freehand" | "text";
  annotationColor: string;
  selectedAnnotationId: string | null;
  maskDataURL: string | null;
  maskTargetPath: string | null;
  maskVisible: boolean;
  maskOpacity: number;
  strokes: Stroke[];
  annotations: Annotation[];
  compareB: HistoryItem | null;
  compareSplit: number;
  toasts: Toast[];
  recentDurations: number[];
  viewZoom: number;
  canvasViewResetTick: number;
  fullscreen: boolean;
  promptHistory: string[];
  promptTemplates: PromptTemplate[];
  batchCount: number;
  loopGeneration: LoopGenerationConfig;
  presets: Preset[];
  customAspectRatios: CustomAspectRatio[];
  theme: ThemeMode;
  fontScale: number;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  selectedPresetId: string | null;
  styleTag: string;
  undoStack: UndoEntry[];
  redoStack: UndoEntry[];
  setField: <K extends keyof StudioState>(key: K, value: StudioState[K]) => void;
  setFullscreen: (value: boolean) => Promise<void>;
  toggleFullscreen: () => Promise<void>;
  setAPIKey: (v: string) => Promise<void>;
  clearError: () => void;
  createProfile: (input: {
    name?: string;
    provider?: UpstreamProvider;
    apiMode: APIMode;
    responsesTransport?: import("../types/domain").ResponsesTransport;
    baseURL?: string;
    requestPolicy?: RequestPolicy;
    imagesNewAPICompat?: boolean;
    allowInsecureConnection?: boolean;
    textModelID?: string;
    imageModelID?: string;
    reasoningEffort?: import("../types/domain").ReasoningEffortValue;
    concurrencyLimit?: number;
    customHeaders?: UpstreamProfile["customHeaders"];
    apiKey?: string;
    setActive?: boolean;
  }) => Promise<string>;
  updateProfile: (id: string, patch: Partial<Omit<UpstreamProfile, "id" | "createdAt">> & { apiKey?: string }) => Promise<boolean>;
  deleteProfile: (id: string) => Promise<void>;
  duplicateProfile: (id: string) => Promise<string | null>;
  setActiveProfile: (id: string) => Promise<void>;
  setAIProfile: (id: string) => Promise<boolean>;
  selectSourceImage: () => Promise<void>;
  chooseBatchInputDir: () => Promise<boolean>;
  chooseBatchInputFiles: () => Promise<boolean>;
  refreshBatchInputDir: () => Promise<void>;
  viewSourceOnCanvas: (index: number) => Promise<void>;
  compareSourceOnCanvas: (index: number) => Promise<void>;
  removeSource: (index: number) => void;
  clearSources: () => void;
  reorderSources: (from: number, to: number) => void;
  // 参考图分工，传 null 是「不指定」。
  setSourceRole: (index: number, role: import("../lib/sourceRoles").SourceRoleId | null) => void;
  // 把输入框里的图拼成一张参考板；确认框由界面先弹。
  buildReferenceBoard: () => Promise<boolean>;
  submit: (options?: SubmitRunOptions) => Promise<void>;
  cancel: () => Promise<void>;
  onHistoryChanged?: (kind: "delete" | "clear" | "import") => void;
  reuseAsSource: (item: HistoryItem, originHistoryId?: string) => Promise<void>;
  applyHistoryParams: (item: HistoryItem) => void;
  regenerateFromHistory: (item: HistoryItem, run?: SubmitRunOptions) => Promise<void>;
  deleteHistoryItem: (id: string) => Promise<void>;
  // 批量删除历史。moveFilesToTrash 为 true 时把这些记录的原图移到系统回收站
  // （只处理应用托管目录里的文件，绝不永久删除）；返回删掉了几条、回收站失败了几个。
  deleteHistoryItems: (
    ids: string[],
    options?: { moveFilesToTrash?: boolean },
  ) => Promise<{ removed: number; trashed: number; trashFailures: string[] }>;
  // 加星 / 取消星标，存储里也更新。
  toggleHistoryStar: (id: string) => Promise<boolean>;
  clearHistory: () => Promise<number>;
  saveCurrentImageAs: () => Promise<void>;
  bootstrap: () => Promise<void>;
  activateMaskTool: () => Promise<boolean>;
  importMaskImage: () => Promise<void>;
  setMaskDataURL: (v: string | null) => void;
  pushStroke: (s: Stroke) => void;
  fillMask: () => Promise<void>;
  invertMask: () => Promise<void>;
  resetMask: () => void;
  addAnnotation: (a: Annotation) => void;
  removeAnnotation: (id: string) => void;
  updateAnnotation: (id: string, patch: Partial<Annotation>) => void;
  clearAnnotations: () => void;
  undo: () => void;
  redo: () => void;
  setCompareB: (item: HistoryItem | null) => void;
  setCompareSplit: (v: number) => void;
  openResultGrid: () => void;
  closeResultGrid: () => void;
  selectBatchResult: (item: HistoryItem) => Promise<void>;
  stepBatchResult: (delta: -1 | 1) => Promise<void>;
  importImageFile: (file: File) => Promise<void>;
  pushToast: (text: string, kind?: Toast["kind"], ttl?: number, action?: Toast["action"]) => void;
  dismissToast: (id: string) => void;
  resultDetail: HistoryItem | null;
  openResultDetail: (item: HistoryItem) => Promise<void>;
  closeResultDetail: () => void;
  savePromptRequest: SavePromptRequest | null;
  savePromptQueue: SavePromptRequest[];
  savePromptSuppressed: boolean;
  // 保存图片时把生成参数写进 PNG。默认关闭，只影响桌面端出图。
  embedImageParams: boolean;
  keepLogs: boolean;
  cleanupPreviewCacheOnExit: boolean;
  completionSound: CompletionSoundConfig;
  completionNotification: CompletionNotificationConfig;
  completionNotificationPermission: SystemNotificationPermissionState;
  ignoredReleaseTag: string;
  appUpdate: AppUpdateInfo | null;
  appUpdateModalOpen: boolean;
  // 应用内更新的下载 / 安装进度。
  appUpdateStatus: AppUpdateStatus;
  // 用户手动检查更新时为 true，用于按钮的加载状态。
  appUpdateChecking: boolean;
  // 点了“立即更新 / 立即安装”后先确认一次最新版本，确认期间为 true，用于按钮的加载状态。
  appUpdatePreparing: boolean;
  // 启动时和运行期间是否自动检查更新；关闭后只能在设置里手动检查。
  autoCheckAppUpdates: boolean;
  // Android 的配置备份（Documents/ImageStudio），卸载重装后可以从这里恢复。
  configBackup: ConfigBackupState;
  // 设置变化后自动写备份；关闭后只在点“立即备份”时写。
  autoBackupConfig: boolean;
  enqueueSavePrompt: (request: SavePromptRequest) => void;
  closeSavePrompt: () => void;
  setSavePromptSuppressed: (value: boolean) => void;
  setEmbedImageParams: (value: boolean) => void;
  setKeepLogs: (value: boolean) => Promise<void>;
  setCleanupPreviewCacheOnExit: (value: boolean) => Promise<void>;
  ignoreAppUpdate: (releaseTag: string) => void;
  dismissAppUpdateModal: () => void;
  // 设置里的“检查更新”：不受分批推送和“跳过此版本”限制，并提示检查结果。
  checkForAppUpdatesManually: () => Promise<void>;
  openAppUpdateModal: () => void;
  startAppUpdate: () => Promise<void>;
  cancelAppUpdate: () => Promise<void>;
  installAppUpdate: () => Promise<void>;
  setAutoCheckAppUpdates: (value: boolean) => void;
  backupConfigNow: () => Promise<void>;
  // 打开系统文件选择器，确认后用选中的备份替换设置和上游配置，并重新加载页面。
  restoreConfigBackup: () => Promise<void>;
  setAutoBackupConfig: (value: boolean) => void;
  setCompletionSoundEnabled: (value: boolean) => void;
  setCompletionSoundMode: (value: CompletionSoundConfig["mode"]) => void;
  setCompletionSoundCustom: (input: { name: string; dataURL: string }) => void;
  resetCompletionSoundCustom: () => void;
  previewCompletionSound: () => Promise<void>;
  setCompletionNotificationEnabled: (value: boolean) => Promise<SystemNotificationPermissionState>;
  requestCompletionNotificationPermission: () => Promise<SystemNotificationPermissionState>;
  materializeCurrentImage: (item: HistoryItem) => Promise<HistoryItem>;
  retryLast: () => Promise<void>;
  retryBatchSaves: () => Promise<void>;
  setHistoryRailCollapsed: (collapsed: boolean) => void;
  loadMoreHistory: () => Promise<void>;
  openHistoryTimeline: () => void;
  closeHistoryTimeline: () => void;
  openUpstreamStats: () => void;
  closeUpstreamStats: () => void;
  pruneHistoryOlderThanDays: (days: number) => Promise<number>;
  // profileId：预设绑定的出图渠道，"" = 不绑定。
  savePreset: (name: string, profileId?: string) => string | null;
  overwritePreset: (id: string, profileId?: string) => boolean;
  updatePreset: (id: string, patch: Partial<Omit<Preset, "id">>) => boolean;
  applyPreset: (id: string) => void;
  deletePreset: (id: string) => void;
  addPromptTemplate: (label: string, text: string) => string | null;
  updatePromptTemplate: (id: string, patch: Partial<Pick<PromptTemplate, "label" | "text">>) => boolean;
  deletePromptTemplate: (id: string) => void;
  exportHistory: () => Promise<void>;
  importHistory: () => Promise<void>;
  setTheme: (t: ThemeMode) => void;
  setFontScale: (v: number) => void;
  setProxyConfig: (mode: ProxyMode, url?: string) => void;
  customAspectRatioModalOpen: boolean;
  openCustomAspectRatioModal: () => void;
  closeCustomAspectRatioModal: () => void;
  addCustomAspectRatio: (width: number, height: number) => boolean;
  deleteCustomAspectRatio: (id: string) => void;
  customSizeModalOpen: boolean;
  openCustomSizeModal: () => void;
  closeCustomSizeModal: () => void;
  applyCustomSize: (width: number, height: number) => boolean;
  settingsOpen: boolean;
  openSettings: () => void;
  closeSettings: () => void;
  // Tests one profile's connection (the image profile when no id is given)
  // without changing which profile generates or optimizes.
  testAPIKey: (profileId?: string) => Promise<void>;
  isTestingKey: boolean;
  // An error's original text (and its raw response file, when the request
  // wrote one), opened from a toast or a notice that shows the friendly
  // version.
  rawErrorView: RawErrorView | null;
  showRawError: (view: RawErrorView) => void;
  closeRawError: () => void;
  isOptimizingPrompt: boolean;
  isInferringPrompt: boolean;
  optimizePrompt: () => Promise<void>;
  inferPromptFromCanvas: () => Promise<void>;
  // 一键直译：只翻译不扩写。译完记着原文，输入框还是译文时能切回去。
  isTranslatingPrompt: boolean;
  promptTranslation: PromptTranslation | null;
  translatePrompt: () => Promise<void>;
  restorePromptTranslation: () => void;
  // 一键清空提示词：清掉前的原文。输入框还空着时能撤销，一有新内容就作废
  // （见 lib/promptClear.ts）。只在这次运行里有效，不存盘。
  promptBeforeClear: string | null;
  // before 是清空前的提示词。桌面上输入框先用浏览器的删除命令清掉（这样 Ctrl+Z
  // 还能撤回），那时 store 里已经是空的，原文要由调用方传进来；不传就取当前的。
  clearPrompt: (before?: string) => void;
  restoreClearedPrompt: () => void;
  upstreamModalOpen: boolean;
  upstreamReturnTarget: "app" | "settings";
  openUpstreamConfig: (returnTarget?: "app" | "settings") => void;
  closeUpstreamConfig: () => void;
  starPromptOpen: boolean;
  starPromptSource: "auto" | "manual";
  openStarPrompt: () => void;
  dismissStarPrompt: () => void;
  newWorkspace: (name?: string) => void;
  switchWorkspace: (id: string) => void;
  closeWorkspace: (id: string) => void;
  renameWorkspace: (id: string, name: string) => void;
  rotateCurrent: (degrees: number) => Promise<void>;
  flipCurrent: (horizontal: boolean) => Promise<void>;
  cropToRect: (x: number, y: number, w: number, h: number) => Promise<void>;
}
