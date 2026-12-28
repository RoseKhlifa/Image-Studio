import type { RequestPolicy, UpstreamProvider } from "../../types/domain";

export type GenerateOptionsLike = {
  apiKey: string;
  customHeaders?: import("../../lib/customHeaders").CustomHeader[];
  mode: string;
  prompt: string;
  size: string;
  quality: string;
  complexity?: string;
  outputFormat: string;
  frameCount?: number;
  frameDurationMs?: number;
  imagePaths: string[];
  imagePath: string;
  maskB64: string;
  seed: number;
  negativePrompt: string;
  background: string;
  outputCompression: number;
  inputFidelity: string;
  imageStyle: string;
  moderation: string;
  userIdentifier?: string;
  baseURL: string;
  textModelID: string;
  imageModelID: string;
  reasoningEffort?: string;
  provider?: UpstreamProvider;
  proxyMode?: string;
  proxyURL?: string;
  apiMode: string;
  responsesTransport?: string;
  requestPolicy: string;
  imagesNewAPICompat?: boolean;
  allowInsecureConnection?: boolean;
  noPromptRevision: boolean;
  concurrencyLimit?: number;
  partialImages?: number;
  fallbackProfile?: {
    baseURL: string;
    apiKey: string;
    customHeaders?: import("../../lib/customHeaders").CustomHeader[];
    textModelID: string;
    imageModelID: string;
    reasoningEffort?: string;
    provider?: UpstreamProvider;
    apiMode: string;
    responsesTransport?: string;
    requestPolicy: RequestPolicy;
    imagesNewAPICompat?: boolean;
    allowInsecureConnection?: boolean;
  };
  autoRetryEnabled?: boolean;
  autoRetryCount?: number;
  disablePreview?: boolean;
  // 打开后把这次的生成参数写进 PNG（仅桌面端出图时）。默认关闭。
  embedParameters?: boolean;
  requestedJobId?: string;
  sourceImages?: Array<{
    path?: string;
    name?: string;
    mimeType?: string | null;
    imageB64?: string | null;
    imageBlob?: Blob | null;
  }>;
};

export type PromptOptimizeOptionsLike = {
  apiKey: string;
  customHeaders?: import("../../lib/customHeaders").CustomHeader[];
  prompt: string;
  mode: string;
  baseURL: string;
  textModelID: string;
  proxyMode?: string;
  proxyURL?: string;
  allowInsecureConnection?: boolean;
  imagePaths: string[];
  imagePath: string;
  // 留空按默认的「优化」走；"translate" 是一键直译，targetLanguage 用 "en" / "zh"。
  task?: string;
  targetLanguage?: string;
  sourceImages?: Array<{
    path?: string;
    name?: string;
    mimeType?: string | null;
    imageB64?: string | null;
    imageBlob?: Blob | null;
  }>;
};

export type ProbeUpstreamOptionsLike = {
  apiKey: string;
  customHeaders?: import("../../lib/customHeaders").CustomHeader[];
  baseURL: string;
  proxyMode?: string;
  proxyURL?: string;
  apiMode?: string;
  provider?: UpstreamProvider;
  responsesTransport?: string;
  allowInsecureConnection?: boolean;
};

export type ProbeUpstreamResultLike = {
  modelCount: number;
  models?: UpstreamModelDescriptorLike[];
  responsesTransport?: string;
  responsesTransportOK?: boolean;
  responsesTransportError?: string;
};

export type UpstreamModelDescriptorLike = {
  id: string;
  object?: string;
  ownedBy?: string;
  displayName?: string;
};

export type CodexAPIConfigLike = {
  provider: string;
  baseURL: string;
  apiKey: string;
  wireAPI: string;
};

export type JobStartedLike = { jobId: string };
export type ImportedImageLike = {
  path: string;
  imageB64?: string;
  imageId?: string;
  previewUrl?: string;
  previewWidth?: number;
  previewHeight?: number;
};
export type BatchInputImageLike = {
  path: string;
  name: string;
  size: number;
  width?: number;
  height?: number;
  previewUrl?: string;
  previewWidth?: number;
  previewHeight?: number;
};
export type BatchInputDirectoryLike = {
  directory: string;
  images: BatchInputImageLike[];
};
export type SelectFilesResponseLike = {
  files: BatchInputImageLike[];
};
export type ImageTransformResultLike = { path: string; acceleration?: string };
export type SelectFileResponseLike = {
  path: string;
  /** 选中文件自己的名字；桌面端 path 可能指向导入目录里带哈希的副本。 */
  name?: string;
  size: number;
  imageB64?: string;
  imageId?: string;
  previewUrl?: string;
  previewWidth?: number;
  previewHeight?: number;
};
export type MediaAssetRefLike = {
  imageId?: string;
  savedPath?: string;
  thumbPath?: string;
  previewUrl?: string;
  fullUrl?: string;
  previewWidth?: number;
  previewHeight?: number;
};
export type CompatibilityStateLike = Record<string, unknown>;
export type AppUpdateInfoLike = {
  currentVersion: string;
  latestVersion: string;
  releaseTag: string;
  releaseName?: string;
  releaseURL: string;
  publishedAt?: string;
  body?: string;
  hasUpdate: boolean;
  source?: string;
  installKind?: string;
  canInstall?: boolean;
  manualReason?: string;
  required?: boolean;
  downloadSize?: number;
};

export type AppUpdateStatusLike = {
  phase?: string;
  version?: string;
  received?: number;
  total?: number;
  error?: string;
  detail?: string;
};

export type AppUpdateOutcomeLike = {
  result?: string;
  fromVersion?: string;
  toVersion?: string;
  currentVersion?: string;
  renamedTo?: string;
};

export type AppReleaseEntryLike = {
  version?: string;
  tag?: string;
  title?: string;
  publishedAt?: string;
  body?: string;
  releaseURL?: string;
};

export type AppReleaseHistoryLike = {
  currentVersion?: string;
  releases?: AppReleaseEntryLike[];
};

export type ConfigBackupInfoLike = {
  // 现在能不能写备份（Android 9 要先选择备份保存的位置）。
  supported?: boolean;
  // “Documents/ImageStudio/image-studio-config.json”这样的位置，用于显示。
  location?: string;
  // 上次写入的时间（毫秒），没写过为 0。
  lastWrittenAt?: number;
};

export type PickedConfigBackupLike = {
  name?: string;
  text?: string;
};

export type AppUpdateProbeResultLike = {
  appVersion?: string;
  currentVersion?: string;
  latestVersion?: string;
  releaseTag?: string;
  releaseURL?: string;
  ignoredReleaseTag?: string;
  updateInfoAvailable: boolean;
  hasUpdate: boolean;
  shouldShowUpdate: boolean;
  appUpdateModalOpen: boolean;
};

export type PromptImportBilingualTextLike = {
  zh?: string;
  en?: string;
};

export type PromptImportPayloadLike = {
  prompt: PromptImportBilingualTextLike;
  negative_prompt?: PromptImportBilingualTextLike;
  aspect_ratio?: string;
  resolvedSize?: string;
};

export type PromptImportActivationLike = {
  tokens?: string[];
  invalidCount?: number;
};
export type HostKind = "wails-desktop" | "android-shell" | "browser";

export type HostCapabilities = {
  localGeneration: boolean;
  promptOptimization: boolean;
  nativeFileDialogs: boolean;
  nativeImageTransforms: boolean;
  imageTransformAcceleration: "gpu-metal" | "gpu-webgl" | "cpu-canvas" | "native" | "none";
  nativeHistoryFileIO: boolean;
  nativeOutputDirectoryPicker: boolean;
  secureCredentialStore: boolean;
};

export type KernelRuntimeMode = "auto" | "local" | "remote";

// 宿主的本地数据库（桌面端在数据目录的 library/library.db）。
export type LibraryStatusLike = {
  path: string;
  historyCount: number;
  settingsCount: number;
  // 旧版存在 WebView IndexedDB 里的历史导入完成的时间；0 表示还没导入。
  webImportedAt: number;
};

export type LibraryHistoryCursorLike = {
  createdAt: number;
  id: string;
};

export type LibraryHistoryPageLike = {
  items: unknown[];
  nextCursor: LibraryHistoryCursorLike | null;
};

// 把图片移进系统回收站的结果，一个路径一行。
export type TrashResultLike = {
  path: string;
  ok: boolean;
  error?: string;
};

export type StorageVolumeLike = {
  path: string;
  freeBytes: number;
  totalBytes: number;
  low: boolean;
};

export type StorageStatusLike = {
  volumes: StorageVolumeLike[];
  lowSpaceBytes: number;
  low: boolean;
};
