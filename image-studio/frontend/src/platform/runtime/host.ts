import { mergeHeaders, normalizeHeaders } from "../../lib/customHeaders.ts";
import { targetPlatform } from "../index.ts";
import {
  RemoteKernelError,
  runRemoteImageJob,
  optimizePromptRemote,
} from "./remoteKernel.ts";
import { validateRemoteBaseURL } from "./remote-kernel/common.ts";
import { googleAPIEndpoint, openAIAPIEndpoint, normalizeOutputFormat, normalizeRequestPolicy } from "../../../../../shared/kernel/requestModel.js";
import {
  canUseWebGLImageTransforms,
  cropVirtualImage,
  flipVirtualImage,
  isVirtualPath,
  openImageDialogFallback,
  openVirtualPath,
  readVirtualImageAsBase64,
  readVirtualText,
  registerVirtualImage,
  registerVirtualText,
  releaseVirtualPath,
  rotateVirtualImage,
  sourceToDataURL,
} from "../../lib/virtualHostStore.ts";
import { compositeMaskedEdit, normalizeMaskForSource, type PreparedMaskComposite } from "../../lib/maskComposite.ts";
import { dataURLFromBase64 } from "../../lib/images.ts";
import {
  browserStoredAPIKey,
  fileNameFromPath,
  saveByDownload,
  setBrowserStoredAPIKey,
} from "./hostBrowser.ts";
import {
  clearLocalEvents,
  emitLocalEvent,
  getForcedKernelRuntimeMode,
  onLocalEvent,
  setForcedKernelRuntimeMode,
} from "./hostEvents.ts";
import {
  canInvokeAndroidMethod,
  getRuntime,
  hasServiceMethod,
  invokeAndroid,
  invokeService,
} from "./hostBindings.ts";
import type {
  BatchInputDirectoryLike,
  CodexAPIConfigLike,
  GenerateOptionsLike,
  HostCapabilities,
  HostKind,
  CompatibilityStateLike,
  AppReleaseHistoryLike,
  AppUpdateInfoLike,
  AppUpdateOutcomeLike,
  AppUpdateProbeResultLike,
  AppUpdateStatusLike,
  ConfigBackupInfoLike,
  ImageTransformResultLike,
  ImportedImageLike,
  JobStartedLike,
  KernelRuntimeMode,
  LibraryHistoryCursorLike,
  LibraryHistoryPageLike,
  LibraryStatusLike,
  MediaAssetRefLike,
  PickedConfigBackupLike,
  ProbeUpstreamOptionsLike,
  ProbeUpstreamResultLike,
  PromptImportActivationLike,
  PromptImportPayloadLike,
  PromptOptimizeOptionsLike,
  SelectFileResponseLike,
  SelectFilesResponseLike,
  StorageStatusLike,
  TrashResultLike,
} from "./hostTypes.ts";

const remoteJobControllers = new Map<string, AbortController>();

function unsupportedMessage(method: string): string {
  const kind = detectHostKind();
  if (kind === "android-shell") {
    return `当前 Android shell 未提供 ${method} 对应的本地内核能力`;
  }
  if (kind === "browser") {
    return `当前浏览器预览环境未注入 ${method} 宿主能力`;
  }
  return `宿主未暴露 ${method} 能力`;
}

function makeJobID(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `job-${crypto.randomUUID()}`;
    }
  } catch {
    // ignore
  }
  return `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function supportsDesktopNativeGPUTransforms(): boolean {
  return detectHostKind() === "wails-desktop" && targetPlatform === "macos";
}

async function persistVirtualTransformResult(
  result: { path: string; imageB64?: string; mimeType?: string; name?: string; acceleration?: string },
  fallbackName: string,
): Promise<ImageTransformResultLike> {
  const imageB64 = result.imageB64 || readVirtualImageAsBase64(result.path);
  const suggested = result.name || fallbackName;
  const imported = await ImportImageFromB64(imageB64, suggested);
  return {
    path: imported.path,
    acceleration: result.acceleration,
  };
}

async function materializeReadablePathAsVirtual(path: string): Promise<ImportedImageLike> {
  const imageB64 = await ReadImageAsBase64(path);
  return registerVirtualImage({
    imageB64,
    suggestedName: fileNameFromPath(path),
  });
}

async function importHistoryFallback(): Promise<string> {
  if (typeof document === "undefined") return "";
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.style.position = "fixed";
    input.style.left = "-9999px";
    document.body.appendChild(input);
    const cleanup = () => input.remove();
    input.addEventListener("change", async () => {
      try {
        const file = input.files?.[0];
        if (!file) {
          cleanup();
          resolve("");
          return;
        }
        cleanup();
        resolve(await file.text());
      } catch (error) {
        cleanup();
        reject(error);
      }
    }, { once: true });
    input.click();
  });
}

async function startRemoteJob(options: GenerateOptionsLike): Promise<JobStartedLike> {
  const jobId = options.requestedJobId?.trim() || makeJobID();
  const controller = new AbortController();
  remoteJobControllers.set(jobId, controller);
  void (async () => {
    try {
      let preparedMask: PreparedMaskComposite | null = null;
      let remoteOptions = options;
      if (options.mode === "edit" && options.maskB64) {
        const firstSource = options.sourceImages?.[0];
        let sourceDataURL = await sourceToDataURL(firstSource);
        const sourcePath = firstSource?.path || options.imagePaths?.[0] || options.imagePath;
        if (!sourceDataURL && sourcePath) {
          const sourceB64 = await ReadImageAsBase64(sourcePath);
          sourceDataURL = dataURLFromBase64(sourceB64);
        }
        if (!sourceDataURL) throw new RemoteKernelError("蒙版任务无法读取第一张源图");
        preparedMask = await normalizeMaskForSource(sourceDataURL, options.maskB64);
        remoteOptions = { ...options, maskB64: preparedMask.maskB64 };
      }
      const result = await runRemoteImageJob({
        payload: {
          ...remoteOptions,
          requestPolicy: normalizeRequestPolicy(remoteOptions.requestPolicy),
          imagesNewAPICompat: remoteOptions.imagesNewAPICompat === true,
          allowInsecureConnection: remoteOptions.allowInsecureConnection === true,
        },
        sourceImages: remoteOptions.sourceImages,
        preparedMask,
      }, {
        signal: controller.signal,
        onLog: (line) => emitLocalEvent(`log:${jobId}`, line),
        onProgress: (stage, elapsed, bytes) => emitLocalEvent(`progress:${jobId}`, { stage, elapsed, bytes }),
        onPartialImage: (partial) => emitLocalEvent(`preview:${jobId}`, {
          imageB64: partial.imageB64,
          revisedPrompt: partial.revisedPrompt || "",
          partialImageIndex: partial.partialImageIndex ?? -1,
          mode: options.mode || "generate",
          prompt: options.prompt,
        }),
      });
      if (controller.signal.aborted) return;
      const finalImageB64 = preparedMask
        ? await compositeMaskedEdit(preparedMask, result.imageB64)
        : result.imageB64;
      const finalOutputFormat = preparedMask ? "png" : normalizeOutputFormat(options.outputFormat || "png");
      const suggestedExtension = finalOutputFormat === "jpeg" ? "jpg" : finalOutputFormat;
      const saved = registerVirtualImage({
        imageB64: finalImageB64,
        suggestedName: `image-${options.mode || "generate"}.${suggestedExtension}`,
      });
      emitLocalEvent(`result:${jobId}`, {
        imageB64: finalImageB64,
        revisedPrompt: result.revisedPrompt,
        sourceEvent: result.sourceEvent,
        savedPath: saved.path,
        rawPath: result.rawPath,
        mode: result.mode,
        prompt: result.prompt,
        outputFormat: finalOutputFormat,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const typed = error instanceof RemoteKernelError
        ? error
        : new RemoteKernelError(String((error as any)?.message || error));
      emitLocalEvent(`error:${jobId}`, {
        message: typed.message,
        rawPath: typed.rawPath || null,
      });
    } finally {
      remoteJobControllers.delete(jobId);
    }
  })();
  return { jobId };
}

function withoutRuntimeSourceImages(options: GenerateOptionsLike): GenerateOptionsLike {
  const { sourceImages: _sourceImages, ...payload } = options;
  return payload;
}

async function runPersistedVirtualTransform(
  path: string,
  transform: (virtualPath: string) => Promise<{ path: string; imageB64?: string; mimeType?: string; name?: string; acceleration?: string }>,
): Promise<ImageTransformResultLike> {
  const imported = await materializeReadablePathAsVirtual(path);
  let resultPath: string | null = null;
  try {
    const result = await transform(imported.path);
    resultPath = result.path;
    return await persistVirtualTransformResult(result, fileNameFromPath(path));
  } finally {
    releaseVirtualPath(imported.path);
    if (resultPath && resultPath !== imported.path) releaseVirtualPath(resultPath);
  }
}

export function detectHostKind(): HostKind {
  if (targetPlatform === "android" || targetPlatform === "android-pad") {
    return canInvokeAndroidMethod("GetOutputDir") || hasServiceMethod("GetOutputDir") ? "android-shell" : "browser";
  }
  if (hasServiceMethod("Generate") && getRuntime()) return "wails-desktop";
  return "browser";
}

export function setKernelRuntimeMode(mode: KernelRuntimeMode) {
  setForcedKernelRuntimeMode(mode);
}

export function getKernelRuntimeMode(): KernelRuntimeMode {
  return getForcedKernelRuntimeMode();
}

export function getHostCapabilities(): HostCapabilities {
  const kind = detectHostKind();
  const localGenerationCapable = kind === "wails-desktop" && hasServiceMethod("Generate") && hasServiceMethod("Edit");
  const localPromptOptimizeCapable = kind === "wails-desktop" && hasServiceMethod("OptimizePrompt");
  const localModeEnabled = getForcedKernelRuntimeMode() !== "remote";
  const hasDesktopNativeTransforms = kind === "wails-desktop"
    && hasServiceMethod("RotateImage")
    && hasServiceMethod("FlipImage")
    && hasServiceMethod("CropImage");
  const webGLTransforms = canUseWebGLImageTransforms();
  const imageTransformAcceleration = supportsDesktopNativeGPUTransforms()
    ? "gpu-metal"
    : webGLTransforms
      ? "gpu-webgl"
      : hasDesktopNativeTransforms
        ? "native"
        : kind === "android-shell" || kind === "browser"
          ? "cpu-canvas"
          : "none";
  return {
    localGeneration: localGenerationCapable && localModeEnabled,
    promptOptimization: localPromptOptimizeCapable && localModeEnabled,
    nativeFileDialogs: kind === "wails-desktop" || canInvokeAndroidMethod("OpenImageDialog"),
    nativeImageTransforms:
      hasDesktopNativeTransforms
      || kind === "android-shell"
      || kind === "browser",
    imageTransformAcceleration,
    nativeHistoryFileIO: kind === "wails-desktop" || canInvokeAndroidMethod("ImportHistoryFromFile"),
    nativeOutputDirectoryPicker: hasServiceMethod("ChooseOutputDir") && kind !== "android-shell",
    secureCredentialStore: kind === "wails-desktop",
  };
}

export function EventsOn(eventName: string, callback: (...args: any[]) => void) {
  const offLocal = onLocalEvent(eventName, callback);
  const runtime = getRuntime();
  const offRuntime = runtime?.EventsOnMultiple
    ? runtime.EventsOnMultiple(eventName, callback, -1)
    : () => undefined;
  return () => {
    offLocal();
    offRuntime();
  };
}

export function EventsOff(eventName: string, ...additionalEventNames: string[]) {
  clearLocalEvents(eventName, ...additionalEventNames);
  getRuntime()?.EventsOff?.(eventName, ...additionalEventNames);
}

export function WindowSetSystemDefaultTheme() {
  getRuntime()?.WindowSetSystemDefaultTheme?.();
}

export function WindowSetLightTheme() {
  getRuntime()?.WindowSetLightTheme?.();
}

export function WindowSetDarkTheme() {
  getRuntime()?.WindowSetDarkTheme?.();
}

export function Generate(options: GenerateOptionsLike): Promise<JobStartedLike> {
  if (getForcedKernelRuntimeMode() === "local" && detectHostKind() !== "wails-desktop") {
    return Promise.reject(new Error("当前宿主不支持强制本地内核"));
  }
  if (getHostCapabilities().localGeneration) {
    return invokeService<JobStartedLike>(unsupportedMessage, "Generate", withoutRuntimeSourceImages(options));
  }
  return startRemoteJob({ ...options, mode: "generate" });
}

export function Edit(options: GenerateOptionsLike): Promise<JobStartedLike> {
  if (getForcedKernelRuntimeMode() === "local" && detectHostKind() !== "wails-desktop") {
    return Promise.reject(new Error("当前宿主不支持强制本地内核"));
  }
  if (getHostCapabilities().localGeneration) {
    return invokeService<JobStartedLike>(unsupportedMessage, "Edit", withoutRuntimeSourceImages(options));
  }
  return startRemoteJob({ ...options, mode: "edit" });
}

export function OptimizePrompt(options: PromptOptimizeOptionsLike): Promise<string> {
  if (getForcedKernelRuntimeMode() === "local" && detectHostKind() !== "wails-desktop") {
    return Promise.reject(new Error("当前宿主不支持强制本地内核"));
  }
  if (getHostCapabilities().promptOptimization) {
    const { sourceImages: _sourceImages, ...nativeOptions } = options;
    return invokeService<string>(unsupportedMessage, "OptimizePrompt", nativeOptions);
  }
  const controller = new AbortController();
  return optimizePromptRemote({
    apiKey: options.apiKey,
    customHeaders: options.customHeaders,
    prompt: options.prompt,
    mode: options.mode,
    baseURL: options.baseURL,
    textModelID: options.textModelID,
    proxyMode: options.proxyMode,
    proxyURL: options.proxyURL,
    allowInsecureConnection: options.allowInsecureConnection === true,
    imagePaths: options.imagePaths,
    imagePath: options.imagePath,
    task: options.task,
    targetLanguage: options.targetLanguage,
    sourceImages: options.sourceImages,
  }, controller.signal);
}

export function Cancel(jobId: string): Promise<void> {
  const remote = remoteJobControllers.get(jobId);
  if (remote) {
    remote.abort();
    remoteJobControllers.delete(jobId);
    return Promise.resolve();
  }
  if (hasServiceMethod("Cancel")) {
    return invokeService<void>(unsupportedMessage, "Cancel", jobId);
  }
  if (canInvokeAndroidMethod("Cancel")) {
    return invokeAndroid<void>(unsupportedMessage, "Cancel", jobId).catch(() => undefined);
  }
  return Promise.resolve();
}

export function OpenImageDialog(): Promise<SelectFileResponseLike> {
  if (hasServiceMethod("OpenImageDialog")) {
    return invokeService<SelectFileResponseLike>(unsupportedMessage, "OpenImageDialog").catch(() => openImageDialogFallback());
  }
  if (canInvokeAndroidMethod("OpenImageDialog")) {
    return invokeAndroid<SelectFileResponseLike>(unsupportedMessage, "OpenImageDialog").catch(() => openImageDialogFallback());
  }
  return openImageDialogFallback();
}

export function OpenMaskImageDialog(): Promise<SelectFileResponseLike> {
  if (hasServiceMethod("OpenMaskImageDialog")) {
    return invokeService<SelectFileResponseLike>(unsupportedMessage, "OpenMaskImageDialog").catch(() => OpenImageDialog());
  }
  if (canInvokeAndroidMethod("OpenMaskImageDialog")) {
    return invokeAndroid<SelectFileResponseLike>(unsupportedMessage, "OpenMaskImageDialog").catch(() => OpenImageDialog());
  }
  return openImageDialogFallback();
}

export function ChooseBatchInputFiles(): Promise<SelectFilesResponseLike> {
  return invokeService<SelectFilesResponseLike>(unsupportedMessage, "ChooseBatchInputFiles");
}

export function OpenImagesDialog(): Promise<SelectFilesResponseLike> {
  if (hasServiceMethod("OpenImagesDialog")) {
    return invokeService<SelectFilesResponseLike>(unsupportedMessage, "OpenImagesDialog");
  }
  return Promise.reject(new Error(unsupportedMessage("OpenImagesDialog")));
}

export function ChooseBatchInputDir(): Promise<BatchInputDirectoryLike> {
  if (hasServiceMethod("ChooseBatchInputDir")) {
    return invokeService<BatchInputDirectoryLike>(unsupportedMessage, "ChooseBatchInputDir");
  }
  return Promise.reject(new Error(unsupportedMessage("ChooseBatchInputDir")));
}

export function ListBatchInputImages(directory: string): Promise<BatchInputDirectoryLike> {
  if (hasServiceMethod("ListBatchInputImages")) {
    return invokeService<BatchInputDirectoryLike>(unsupportedMessage, "ListBatchInputImages", directory);
  }
  return Promise.reject(new Error(unsupportedMessage("ListBatchInputImages")));
}

export function GetOutputDir(): Promise<string> {
  if (hasServiceMethod("GetOutputDir")) {
    return invokeService<string>(unsupportedMessage, "GetOutputDir");
  }
  if (canInvokeAndroidMethod("GetOutputDir")) {
    return invokeAndroid<string>(unsupportedMessage, "GetOutputDir");
  }
  return Promise.resolve("");
}

export function canLoadCodexAPIConfig(): boolean {
  return detectHostKind() === "wails-desktop" && hasServiceMethod("LoadCodexAPIConfig");
}

export function LoadCodexAPIConfig(): Promise<CodexAPIConfigLike> {
  if (hasServiceMethod("LoadCodexAPIConfig")) {
    return invokeService<CodexAPIConfigLike>(unsupportedMessage, "LoadCodexAPIConfig");
  }
  return Promise.reject(new Error(unsupportedMessage("LoadCodexAPIConfig")));
}

export function canImportPromptByToken(): boolean {
  return detectHostKind() === "wails-desktop" && hasServiceMethod("ImportPromptByToken");
}

export function ActivatePromptImportListener(): Promise<PromptImportActivationLike> {
  if (hasServiceMethod("ActivatePromptImportListener")) {
    return invokeService<PromptImportActivationLike>(unsupportedMessage, "ActivatePromptImportListener");
  }
  return Promise.resolve({ tokens: [], invalidCount: 0 });
}

export function ImportPromptByToken(token: string): Promise<PromptImportPayloadLike> {
  if (hasServiceMethod("ImportPromptByToken")) {
    return invokeService<PromptImportPayloadLike>(unsupportedMessage, "ImportPromptByToken", token);
  }
  return Promise.reject(new Error(unsupportedMessage("ImportPromptByToken")));
}

export function DeleteStoredAPIKey(user: string): Promise<void> {
  if (hasServiceMethod("DeleteStoredAPIKey")) {
    return invokeService<void>(unsupportedMessage, "DeleteStoredAPIKey", user);
  }
  if (canInvokeAndroidMethod("DeleteStoredAPIKey")) {
    return invokeAndroid<void>(unsupportedMessage, "DeleteStoredAPIKey", user);
  }
  setBrowserStoredAPIKey(user, "");
  return Promise.resolve();
}

export function GetStoredAPIKey(user: string): Promise<string> {
  if (hasServiceMethod("GetStoredAPIKey")) {
    return invokeService<string>(unsupportedMessage, "GetStoredAPIKey", user);
  }
  if (canInvokeAndroidMethod("GetStoredAPIKey")) {
    return invokeAndroid<string>(unsupportedMessage, "GetStoredAPIKey", user);
  }
  return Promise.resolve(browserStoredAPIKey(user));
}

export function SetStoredAPIKey(user: string, value: string): Promise<void> {
  if (hasServiceMethod("SetStoredAPIKey")) {
    return invokeService<void>(unsupportedMessage, "SetStoredAPIKey", user, value);
  }
  if (canInvokeAndroidMethod("SetStoredAPIKey")) {
    return invokeAndroid<void>(unsupportedMessage, "SetStoredAPIKey", user, value);
  }
  setBrowserStoredAPIKey(user, value);
  return Promise.resolve();
}

async function saveAndroidChunks(data: string, name: string): Promise<string> {
  if (!data) throw new Error("原图为空");
  const id = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  const step = 256 * 1024; // Multiple of four, so each base64 block decodes independently.
  for (let i = 0; i < data.length; i += step) {
    const args = [id, i / 4 * 3, data.slice(i, i + step)];
    if (i + step >= data.length) return invokeAndroid<string>(unsupportedMessage, "SaveImageChunk", ...args, name);
    await invokeAndroid(unsupportedMessage, "SaveImageChunk", ...args);
  }
  throw new Error("图片传输中断");
}

export function SaveImageAs(imageB64: string, suggestedName: string): Promise<string> {
  if (hasServiceMethod("SaveImageAs")) {
    return invokeService<string>(unsupportedMessage, "SaveImageAs", imageB64, suggestedName);
  }
  if (canInvokeAndroidMethod("SaveImageAs")) {
    return saveAndroidChunks(imageB64, suggestedName);
  }
  const mimeType = suggestedName.toLowerCase().endsWith(".jpg") || suggestedName.toLowerCase().endsWith(".jpeg")
    ? "image/jpeg"
    : suggestedName.toLowerCase().endsWith(".webp")
      ? "image/webp"
      : suggestedName.toLowerCase().endsWith(".gif")
        ? "image/gif"
        : suggestedName.toLowerCase().endsWith(".svg")
          ? "image/svg+xml"
          : "image/png";
  return Promise.resolve(saveByDownload(new Blob([Uint8Array.from(atob(imageB64), (ch) => ch.charCodeAt(0))], { type: mimeType }), suggestedName));
}

export function SaveImagePathAs(path: string, suggestedName: string): Promise<string> {
  if (hasServiceMethod("SaveImagePathAs")) {
    return invokeService<string>(unsupportedMessage, "SaveImagePathAs", path, suggestedName);
  }
  if (isVirtualPath(path)) {
    return ReadImageAsBase64(path).then((b64) => SaveImageAs(b64, suggestedName));
  }
  if (canInvokeAndroidMethod("SaveImagePathAs")) {
    return invokeAndroid<string>(unsupportedMessage, "SaveImagePathAs", path, suggestedName);
  }
  return ReadImageAsBase64(path).then((b64) => SaveImageAs(b64, suggestedName));
}

export function BeginNativeFileDrag(path: string): Promise<void> {
  if (hasServiceMethod("BeginNativeFileDrag")) {
    return invokeService<void>(unsupportedMessage, "BeginNativeFileDrag", path);
  }
  return Promise.reject(new Error(unsupportedMessage("BeginNativeFileDrag")));
}

export function SaveImageToDir(imageB64: string, directory: string, suggestedName: string): Promise<string> {
  if (hasServiceMethod("SaveImageToDir")) {
    return invokeService<string>(unsupportedMessage, "SaveImageToDir", imageB64, directory, suggestedName);
  }
  if (canInvokeAndroidMethod("SaveImageToDir")) {
    return saveAndroidChunks(imageB64, suggestedName);
  }
  return Promise.reject(new Error(unsupportedMessage("SaveImageToDir")));
}

export function SaveImagePathToDir(path: string, directory: string, suggestedName: string): Promise<string> {
  if (hasServiceMethod("SaveImagePathToDir")) {
    return invokeService<string>(unsupportedMessage, "SaveImagePathToDir", path, directory, suggestedName);
  }
  if (isVirtualPath(path)) {
    return ReadImageAsBase64(path).then((b64) => SaveImageToDir(b64, directory, suggestedName));
  }
  if (canInvokeAndroidMethod("SaveImagePathToDir")) {
    return invokeAndroid<string>(unsupportedMessage, "SaveImagePathToDir", path, directory, suggestedName);
  }
  return ReadImageAsBase64(path).then((b64) => SaveImageToDir(b64, directory, suggestedName));
}

export function RegisterMediaAsset(savedPath: string, thumbPath: string): Promise<MediaAssetRefLike> {
  if (hasServiceMethod("RegisterMediaAsset")) {
    return invokeService<MediaAssetRefLike>(unsupportedMessage, "RegisterMediaAsset", savedPath, thumbPath);
  }
  return Promise.resolve({ savedPath, thumbPath });
}

export function RegisterImportedImageAsset(path: string): Promise<MediaAssetRefLike> {
  if (hasServiceMethod("RegisterImportedImageAsset")) {
    return invokeService<MediaAssetRefLike>(unsupportedMessage, "RegisterImportedImageAsset", path);
  }
  return Promise.resolve({ savedPath: path });
}

export function ImportImageFromB64(imageB64: string, suggestedName: string): Promise<ImportedImageLike> {
  if (hasServiceMethod("ImportImageFromB64")) {
    return invokeService<ImportedImageLike>(unsupportedMessage, "ImportImageFromB64", imageB64, suggestedName)
      .catch(() => registerVirtualImage({ imageB64, suggestedName }));
  }
  if (canInvokeAndroidMethod("ImportImageFromB64")) {
    return invokeAndroid<ImportedImageLike>(unsupportedMessage, "ImportImageFromB64", imageB64, suggestedName)
      .catch(() => registerVirtualImage({ imageB64, suggestedName }));
  }
  return Promise.resolve(registerVirtualImage({ imageB64, suggestedName }));
}

export function RotateImage(path: string, degrees: number): Promise<ImageTransformResultLike> {
  if (isVirtualPath(path)) {
    return rotateVirtualImage(path, degrees).then((result) => ({ path: result.path, acceleration: result.acceleration || "cpu-canvas" }));
  }
  if (supportsDesktopNativeGPUTransforms()) {
    return invokeService<ImageTransformResultLike>(unsupportedMessage, "RotateImage", path, degrees);
  }
  return runPersistedVirtualTransform(path, (virtualPath) => rotateVirtualImage(virtualPath, degrees));
}

export function FlipImage(path: string, horizontal: boolean): Promise<ImageTransformResultLike> {
  if (isVirtualPath(path)) {
    return flipVirtualImage(path, horizontal).then((result) => ({ path: result.path, acceleration: result.acceleration || "cpu-canvas" }));
  }
  if (supportsDesktopNativeGPUTransforms()) {
    return invokeService<ImageTransformResultLike>(unsupportedMessage, "FlipImage", path, horizontal);
  }
  return runPersistedVirtualTransform(path, (virtualPath) => flipVirtualImage(virtualPath, horizontal));
}

export function CropImage(path: string, x: number, y: number, width: number, height: number): Promise<ImageTransformResultLike> {
  if (isVirtualPath(path)) {
    return cropVirtualImage(path, x, y, width, height).then((result) => ({ path: result.path, acceleration: result.acceleration || "cpu-canvas" }));
  }
  if (supportsDesktopNativeGPUTransforms()) {
    return invokeService<ImageTransformResultLike>(unsupportedMessage, "CropImage", path, x, y, width, height);
  }
  return runPersistedVirtualTransform(path, (virtualPath) => cropVirtualImage(virtualPath, x, y, width, height));
}

export function ReadImageAsBase64(path: string): Promise<string> {
  if (isVirtualPath(path)) {
    // A memory:// image disappears when the page reloads. Reject instead of
    // throwing synchronously, so callers' .catch() fallbacks actually run.
    return new Promise((resolve) => resolve(readVirtualImageAsBase64(path)));
  }
  if (canInvokeAndroidMethod("ReadImageAsBase64")) {
    return invokeAndroid<string>(unsupportedMessage, "ReadImageAsBase64", path);
  }
  return invokeService<string>(unsupportedMessage, "ReadImageAsBase64", path);
}

// 导出文件名与桌面端一致，例如 image-studio-history-20261203-153000.json。
export function exportFileName(prefix: string, now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${prefix}-${date}-${time}.json`;
}

// Android 由用户在系统文件选择器里决定保存位置；取消时返回空字符串。
export function ExportHistoryToFile(jsonContent: string): Promise<string> {
  if (hasServiceMethod("ExportHistoryToFile")) {
    return invokeService<string>(unsupportedMessage, "ExportHistoryToFile", jsonContent);
  }
  if (canInvokeAndroidMethod("ExportHistoryToFile")) {
    return invokeAndroid<string>(unsupportedMessage, "ExportHistoryToFile", jsonContent, exportFileName("image-studio-history"));
  }
  return Promise.resolve(saveByDownload(new Blob([jsonContent], { type: "application/json" }), exportFileName("image-studio-history")));
}

export function ImportHistoryFromFile(): Promise<string> {
  if (hasServiceMethod("ImportHistoryFromFile")) {
    return invokeService<string>(unsupportedMessage, "ImportHistoryFromFile");
  }
  if (canInvokeAndroidMethod("ImportHistoryFromFile")) {
    return invokeAndroid<string>(unsupportedMessage, "ImportHistoryFromFile");
  }
  return importHistoryFallback();
}

// Android WebView 不处理 blob 下载，以前这里什么都没保存却提示导出成功。
export function ExportUpstreamConfigToFile(jsonContent: string): Promise<string> {
  if (hasServiceMethod("ExportUpstreamConfigToFile")) {
    return invokeService<string>(unsupportedMessage, "ExportUpstreamConfigToFile", jsonContent);
  }
  if (canInvokeAndroidMethod("ExportUpstreamConfigToFile")) {
    return invokeAndroid<string>(unsupportedMessage, "ExportUpstreamConfigToFile", jsonContent, exportFileName("image-studio-upstream-config"));
  }
  return Promise.resolve(saveByDownload(new Blob([jsonContent], { type: "application/json" }), exportFileName("image-studio-upstream-config")));
}

// Android WebView 没有处理 <input type="file">，隐藏输入框点了没有反应。
export function ImportUpstreamConfigFromFile(): Promise<string> {
  if (hasServiceMethod("ImportUpstreamConfigFromFile")) {
    return invokeService<string>(unsupportedMessage, "ImportUpstreamConfigFromFile");
  }
  if (canInvokeAndroidMethod("ImportUpstreamConfigFromFile")) {
    return invokeAndroid<string>(unsupportedMessage, "ImportUpstreamConfigFromFile");
  }
  return importHistoryFallback();
}

// Android 把配置备份写到 Documents/ImageStudio，卸载重装后还在；
// 桌面端的配置本来就保存在用户目录里，不需要这一项。
export function canBackupConfigToDevice(): boolean {
  return canInvokeAndroidMethod("WriteConfigBackup");
}

export function GetConfigBackupInfo(): Promise<ConfigBackupInfoLike | null> {
  if (!canBackupConfigToDevice()) return Promise.resolve(null);
  return invokeAndroid<ConfigBackupInfoLike>(unsupportedMessage, "GetConfigBackupInfo").catch(() => null);
}

// 覆盖写入备份，返回它所在的位置（用于显示）。
export function WriteConfigBackup(text: string): Promise<string> {
  return invokeAndroid<string>(unsupportedMessage, "WriteConfigBackup", text);
}

// 本次安装写过的备份，例如清除应用数据之后；重装前留下的备份读不到，没有时返回空字符串。
export function ReadOwnConfigBackup(): Promise<string> {
  if (!canBackupConfigToDevice()) return Promise.resolve("");
  return invokeAndroid<string | null>(unsupportedMessage, "ReadOwnConfigBackup")
    .then((text) => (typeof text === "string" ? text : ""))
    .catch(() => "");
}

// 在 Documents/ImageStudio 打开系统文件选择器；用户取消时返回 null。
export function PickConfigBackup(): Promise<PickedConfigBackupLike | null> {
  return invokeAndroid<PickedConfigBackupLike | null>(unsupportedMessage, "PickConfigBackup").then((picked) => picked ?? null);
}

// 从选中的文件恢复后，之后的备份继续写到这个文件，不再新建一份。
export function UsePickedConfigBackup(): Promise<void> {
  return invokeAndroid<void>(unsupportedMessage, "UsePickedConfigBackup");
}

// Android 9 不能自己在 Documents 里建文件：用系统保存对话框选一次位置。
// 取消时返回 null，否则返回所选文件能不能用来保存备份。
export function ChooseConfigBackupFile(): Promise<boolean | null> {
  return invokeAndroid<boolean | null>(unsupportedMessage, "ChooseConfigBackupFile")
    .then((chosen) => (typeof chosen === "boolean" ? chosen : null));
}

export function LoadCompatibilityState(): Promise<CompatibilityStateLike | null> {
  if (hasServiceMethod("LoadCompatibilityState")) {
    return invokeService<CompatibilityStateLike>(unsupportedMessage, "LoadCompatibilityState")
      .catch(() => null);
  }
  return Promise.resolve(null);
}

export function SaveCompatibilityState(state: CompatibilityStateLike): Promise<void> {
  if (hasServiceMethod("SaveCompatibilityState")) {
    return invokeService<void>(unsupportedMessage, "SaveCompatibilityState", state);
  }
  return Promise.resolve();
}

// 历史记录和设置可以交给宿主的本地数据库保存，不再只放在 WebView 的存储里。
// 桌面端由 Go 后端提供；Android 壳提供同名方法后也会走这里，旧版壳会拒绝这些
// 调用，前端随之继续使用 IndexedDB。
export function canUseHostLibrary(): boolean {
  return hasServiceMethod("LibraryStatus") || detectHostKind() === "android-shell";
}

function invokeLibrary<T>(method: string, ...args: unknown[]): Promise<T> {
  if (hasServiceMethod(method)) return invokeService<T>(unsupportedMessage, method, ...args);
  if (detectHostKind() === "android-shell") return invokeAndroid<T>(unsupportedMessage, method, ...args);
  return Promise.reject(new Error(unsupportedMessage(method)));
}

export function LibraryStatus(): Promise<LibraryStatusLike> {
  return invokeLibrary<LibraryStatusLike>("LibraryStatus");
}

export function LibraryMarkWebImported(): Promise<void> {
  return invokeLibrary<void>("LibraryMarkWebImported");
}

export function LibraryHistoryPage(cursor: LibraryHistoryCursorLike | null, limit: number): Promise<LibraryHistoryPageLike> {
  return invokeLibrary<LibraryHistoryPageLike>("LibraryHistoryPage", cursor, limit);
}

export function LibraryHistoryAll(limit = 0): Promise<unknown[]> {
  return invokeLibrary<unknown[] | null>("LibraryHistoryAll", limit).then((items) => items ?? []);
}

export function LibraryHistoryPut(items: unknown[]): Promise<void> {
  return invokeLibrary<void>("LibraryHistoryPut", items);
}

export function LibraryHistoryMissing(ids: string[]): Promise<string[]> {
  return invokeLibrary<string[] | null>("LibraryHistoryMissing", ids).then((missing) => missing ?? []);
}

export function LibraryHistoryDelete(ids: string[]): Promise<void> {
  return invokeLibrary<void>("LibraryHistoryDelete", ids);
}

export function LibraryHistoryDeleteBefore(cutoff: number): Promise<string[]> {
  return invokeLibrary<string[] | null>("LibraryHistoryDeleteBefore", Math.floor(cutoff)).then((ids) => ids ?? []);
}

export function LibraryHistoryClear(): Promise<string[]> {
  return invokeLibrary<string[] | null>("LibraryHistoryClear").then((ids) => ids ?? []);
}

// 只看星标：筛选交给存储层，所以界面上还没翻到的旧记录也找得到。
// 宿主没有这个方法（旧版 Android 壳）时抛错，调用方退回只筛已加载的那些。
export function canQueryStarredHistory(): boolean {
  return hasServiceMethod("LibraryHistoryStarred");
}

export function LibraryHistoryStarred(limit = 0): Promise<unknown[]> {
  return invokeLibrary<unknown[] | null>("LibraryHistoryStarred", Math.floor(limit)).then((items) => items ?? []);
}

// 按出图文件找记录，修改链顺着源图往上找时用。
export function canQueryHistoryBySavedPath(): boolean {
  return hasServiceMethod("LibraryHistoryBySavedPath");
}

export function LibraryHistoryBySavedPath(path: string): Promise<unknown | null> {
  return invokeLibrary<unknown | null>("LibraryHistoryBySavedPath", path).then((doc) => doc ?? null);
}

export function LibrarySettings(): Promise<Record<string, string>> {
  return invokeLibrary<Record<string, string> | null>("LibrarySettings").then((settings) => settings ?? {});
}

export function LibrarySettingsUpdate(set: Record<string, string>, remove: string[]): Promise<void> {
  return invokeLibrary<void>("LibrarySettingsUpdate", set, remove);
}

// 上游请求记录（给上游统计用）。桌面端的 Go 后端提供；Android 壳还没有这些方法，
// 前端改存 WebView 的 IndexedDB。
export function canUseHostRunLibrary(): boolean {
  return hasServiceMethod("LibraryRunsPut");
}

export function LibraryRunsPut(runs: unknown[]): Promise<void> {
  return invokeLibrary<void>("LibraryRunsPut", runs);
}

export function LibraryRunsSince(since: number, limit = 0): Promise<unknown[]> {
  return invokeLibrary<unknown[] | null>("LibraryRunsSince", Math.floor(since), Math.floor(limit)).then((runs) => runs ?? []);
}

export function LibraryRunsDeleteBefore(cutoff: number): Promise<number> {
  return invokeLibrary<number | null>("LibraryRunsDeleteBefore", Math.floor(cutoff)).then((count) => Number(count) || 0);
}

export function LibraryRunsClear(): Promise<number> {
  return invokeLibrary<number | null>("LibraryRunsClear").then((count) => Number(count) || 0);
}

// 数据目录和输出目录所在磁盘的剩余空间；宿主不支持时返回 null。
export function StorageStatus(): Promise<StorageStatusLike | null> {
  if (!hasServiceMethod("StorageStatus") && detectHostKind() !== "android-shell") return Promise.resolve(null);
  return invokeLibrary<StorageStatusLike>("StorageStatus").catch(() => null);
}

export function CheckForAppUpdate(): Promise<AppUpdateInfoLike | null> {
  if (hasServiceMethod("CheckForAppUpdate")) {
    return invokeService<AppUpdateInfoLike>(unsupportedMessage, "CheckForAppUpdate")
      .catch(() => null);
  }
  if (canInvokeAndroidMethod("CheckForAppUpdate")) {
    return invokeAndroid<AppUpdateInfoLike>(unsupportedMessage, "CheckForAppUpdate").catch(() => null);
  }
  return Promise.resolve(null);
}

// 手动检查不受分批推送限制，失败时把错误交给调用方提示。
export function CheckForAppUpdateManually(): Promise<AppUpdateInfoLike | null> {
  if (hasServiceMethod("CheckForAppUpdateManually")) {
    return invokeService<AppUpdateInfoLike>(unsupportedMessage, "CheckForAppUpdateManually");
  }
  if (canInvokeAndroidMethod("CheckForAppUpdateManually")) {
    return invokeAndroid<AppUpdateInfoLike>(unsupportedMessage, "CheckForAppUpdateManually");
  }
  return CheckForAppUpdate();
}

// 宿主能检查更新（桌面端和 Android）。
export function canCheckForAppUpdates(): boolean {
  return hasServiceMethod("CheckForAppUpdate") || canInvokeAndroidMethod("CheckForAppUpdate");
}

// 版本历史：签名的 changelog.json，新的版本在前。失败时把错误交给调用方显示。
export function GetAppReleaseHistory(): Promise<AppReleaseHistoryLike | null> {
  if (hasServiceMethod("GetAppReleaseHistory")) {
    return invokeService<AppReleaseHistoryLike>(unsupportedMessage, "GetAppReleaseHistory");
  }
  if (canInvokeAndroidMethod("GetAppReleaseHistory")) {
    return invokeAndroid<AppReleaseHistoryLike>(unsupportedMessage, "GetAppReleaseHistory");
  }
  return Promise.resolve(null);
}

// 宿主能读版本历史。前端和宿主一起打包发布，有检查更新的宿主就带着这个接口。
export function canReadAppReleaseHistory(): boolean {
  return hasServiceMethod("GetAppReleaseHistory") || canInvokeAndroidMethod("GetAppReleaseHistory");
}

// 宿主能在应用内下载并安装更新（桌面端和 Android）。
export function canInstallAppUpdatesInApp(): boolean {
  if (hasServiceMethod("StartAppUpdate") && hasServiceMethod("InstallAppUpdate")) return true;
  return canInvokeAndroidMethod("StartAppUpdate") && canInvokeAndroidMethod("InstallAppUpdate");
}

export const APP_UPDATE_STATUS_EVENT = "app-update:status";

export function StartAppUpdate(): Promise<AppUpdateStatusLike> {
  if (!hasServiceMethod("StartAppUpdate") && canInvokeAndroidMethod("StartAppUpdate")) {
    return invokeAndroid<AppUpdateStatusLike>(unsupportedMessage, "StartAppUpdate");
  }
  return invokeService<AppUpdateStatusLike>(unsupportedMessage, "StartAppUpdate");
}

export function CancelAppUpdate(): Promise<AppUpdateStatusLike | null> {
  if (hasServiceMethod("CancelAppUpdate")) {
    return invokeService<AppUpdateStatusLike>(unsupportedMessage, "CancelAppUpdate");
  }
  if (canInvokeAndroidMethod("CancelAppUpdate")) {
    return invokeAndroid<AppUpdateStatusLike>(unsupportedMessage, "CancelAppUpdate");
  }
  return Promise.resolve(null);
}

export function GetAppUpdateStatus(): Promise<AppUpdateStatusLike | null> {
  if (hasServiceMethod("GetAppUpdateStatus")) {
    return invokeService<AppUpdateStatusLike>(unsupportedMessage, "GetAppUpdateStatus").catch(() => null);
  }
  if (canInvokeAndroidMethod("GetAppUpdateStatus")) {
    return invokeAndroid<AppUpdateStatusLike>(unsupportedMessage, "GetAppUpdateStatus").catch(() => null);
  }
  return Promise.resolve(null);
}

// 桌面端成功后应用会在片刻后退出，由安装程序或新版本接手；
// Android 会打开系统安装界面（第一次先打开“安装未知应用”的授权页）。
export function InstallAppUpdate(): Promise<void> {
  if (!hasServiceMethod("InstallAppUpdate") && canInvokeAndroidMethod("InstallAppUpdate")) {
    return invokeAndroid<void>(unsupportedMessage, "InstallAppUpdate");
  }
  return invokeService<void>(unsupportedMessage, "InstallAppUpdate");
}

export function ConsumeAppUpdateOutcome(): Promise<AppUpdateOutcomeLike | null> {
  if (hasServiceMethod("ConsumeAppUpdateOutcome")) {
    return invokeService<AppUpdateOutcomeLike>(unsupportedMessage, "ConsumeAppUpdateOutcome").catch(() => null);
  }
  if (canInvokeAndroidMethod("ConsumeAppUpdateOutcome")) {
    return invokeAndroid<AppUpdateOutcomeLike>(unsupportedMessage, "ConsumeAppUpdateOutcome").catch(() => null);
  }
  return Promise.resolve(null);
}

export function OnAppUpdateStatus(callback: (status: AppUpdateStatusLike) => void): () => void {
  return EventsOn(APP_UPDATE_STATUS_EVENT, (status?: AppUpdateStatusLike) => callback(status ?? {}));
}

export function WriteAppUpdateProbe(result: AppUpdateProbeResultLike): Promise<void> {
  if (hasServiceMethod("WriteAppUpdateProbe")) {
    return invokeService<void>(unsupportedMessage, "WriteAppUpdateProbe", result);
  }
  return Promise.resolve();
}

export function RegisterTrustedOutputDir(root: string): Promise<void> {
  if (hasServiceMethod("RegisterTrustedOutputDir")) {
    return invokeService<void>(unsupportedMessage, "RegisterTrustedOutputDir", root);
  }
  return Promise.resolve();
}

export function SetKeepLogsEnabled(enabled: boolean): Promise<void> {
  if (hasServiceMethod("SetKeepLogsEnabled")) {
    return invokeService<void>(unsupportedMessage, "SetKeepLogsEnabled", enabled);
  }
  return Promise.resolve();
}

export function SetCleanupPreviewCacheOnExitEnabled(enabled: boolean): Promise<void> {
  if (hasServiceMethod("SetCleanupPreviewCacheOnExitEnabled")) {
    return invokeService<void>(unsupportedMessage, "SetCleanupPreviewCacheOnExitEnabled", enabled);
  }
  return Promise.resolve();
}

export function SetOutputDir(path: string): Promise<void> {
  if (hasServiceMethod("SetOutputDir")) {
    return invokeService<void>(unsupportedMessage, "SetOutputDir", path);
  }
  if (canInvokeAndroidMethod("SetOutputDir")) {
    return invokeAndroid<void>(unsupportedMessage, "SetOutputDir", path);
  }
  return Promise.resolve();
}

export function ChooseOutputDir(): Promise<string> {
  if (hasServiceMethod("ChooseOutputDir")) {
    return invokeService<string>(unsupportedMessage, "ChooseOutputDir");
  }
  if (canInvokeAndroidMethod("ChooseOutputDir")) {
    return invokeAndroid<string>(unsupportedMessage, "ChooseOutputDir");
  }
  return GetOutputDir();
}

export function ChooseDirectory(title: string): Promise<string> {
  if (hasServiceMethod("ChooseDirectory")) {
    return invokeService<string>(unsupportedMessage, "ChooseDirectory", title);
  }
  return Promise.reject(new Error(unsupportedMessage("ChooseDirectory")));
}

export function SaveBatchOutput(savedPath: string, sourcePath: string, outputDir: string, prefix: string): Promise<string> {
  return invokeService<string>(unsupportedMessage, "SaveBatchOutput", savedPath, sourcePath, outputDir, prefix);
}

export function OpenOutputDir(): Promise<void> {
  if (hasServiceMethod("OpenOutputDir")) {
    return invokeService<void>(unsupportedMessage, "OpenOutputDir");
  }
  if (canInvokeAndroidMethod("OpenOutputDir")) {
    return invokeAndroid<void>(unsupportedMessage, "OpenOutputDir");
  }
  return Promise.reject(new Error(unsupportedMessage("OpenOutputDir")));
}

export function OpenExternalURL(url: string): Promise<void> {
  if (canInvokeAndroidMethod("OpenExternalURL")) {
    return invokeAndroid<void>(unsupportedMessage, "OpenExternalURL", url).catch(() => {
      const opened = typeof window !== "undefined" ? window.open(url, "_blank", "noopener,noreferrer") : null;
      if (!opened && typeof window !== "undefined") window.location.href = url;
    });
  }
  if (!hasServiceMethod("OpenExternalURL")) {
    if (typeof window !== "undefined") {
      const opened = window.open(url, "_blank", "noopener,noreferrer");
      if (!opened) window.location.href = url;
      return Promise.resolve();
    }
    return Promise.reject(new Error(unsupportedMessage("OpenExternalURL")));
  }
  return invokeService<void>(unsupportedMessage, "OpenExternalURL", url);
}

export function OpenFile(path: string): Promise<void> {
  if (isVirtualPath(path)) {
    return openVirtualPath(path);
  }
  if (canInvokeAndroidMethod("OpenFile")) {
    return invokeAndroid<void>(unsupportedMessage, "OpenFile", path);
  }
  return invokeService<void>(unsupportedMessage, "OpenFile", path);
}

// Desktop only: show a saved file selected in Explorer / Finder.
export function canRevealFile(): boolean {
  return hasServiceMethod("RevealFile");
}

export function RevealFile(path: string): Promise<void> {
  if (hasServiceMethod("RevealFile")) {
    return invokeService<void>(unsupportedMessage, "RevealFile", path);
  }
  return Promise.reject(new Error(unsupportedMessage("RevealFile")));
}

// 把图片移进系统回收站（桌面端）。安卓和浏览器没有这个方法，界面据此不显示
// 「同时把原图移到回收站」这一项。
export function canMoveImagesToTrash(): boolean {
  return hasServiceMethod("MoveImagesToTrash");
}

export function MoveImagesToTrash(paths: string[]): Promise<TrashResultLike[]> {
  if (hasServiceMethod("MoveImagesToTrash")) {
    return invokeService<TrashResultLike[] | null>(unsupportedMessage, "MoveImagesToTrash", paths)
      .then((results) => results ?? []);
  }
  return Promise.reject(new Error(unsupportedMessage("MoveImagesToTrash")));
}

export function ReadTextFile(path: string): Promise<string> {
  if (isVirtualPath(path)) {
    return new Promise((resolve) => resolve(readVirtualText(path)));
  }
  if (canInvokeAndroidMethod("ReadTextFile")) {
    return invokeAndroid<string>(unsupportedMessage, "ReadTextFile", path);
  }
  return invokeService<string>(unsupportedMessage, "ReadTextFile", path);
}

export async function probeCurrentUpstream(
  baseURL: string,
  apiKey: string,
  proxyMode = "system",
  proxyURL = "",
  apiMode = "responses",
  responsesTransport = "sse",
  allowInsecureConnection = false,
  signal?: AbortSignal,
  provider: ProbeUpstreamOptionsLike["provider"] = "openai",
  customHeaders?: ProbeUpstreamOptionsLike["customHeaders"],
): Promise<ProbeUpstreamResultLike> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const options: ProbeUpstreamOptionsLike = {
    baseURL,
    apiKey,
    proxyMode,
    proxyURL,
    apiMode,
    responsesTransport,
    ...(customHeaders?.length ? { customHeaders: normalizeHeaders(customHeaders) } : {}),
    ...(provider !== "openai" ? { provider } : {}),
    ...(allowInsecureConnection ? { allowInsecureConnection: true } : {}),
  };
  if (hasServiceMethod("ProbeUpstream")) {
    return invokeService<ProbeUpstreamResultLike>(unsupportedMessage, "ProbeUpstream", options);
  }
  if (canInvokeAndroidMethod("ProbeUpstream")) {
    return invokeAndroid<ProbeUpstreamResultLike>(unsupportedMessage, "ProbeUpstream", options);
  }
  if (proxyMode !== "system" || allowInsecureConnection) {
    throw new Error("浏览器不能控制代理或绕过证书校验，请使用本地内核");
  }
  if (apiMode === "responses" && responsesTransport === "websocket") {
    throw new Error("浏览器无法设置 WebSocket 握手请求头，请选择 HTTP SSE 或使用本地内核");
  }
  const base = validateRemoteBaseURL(baseURL, false);
  const google = provider === "google";
  const defaults: Record<string, string> = { Accept: "application/json" };
  if (google) defaults["X-Goog-Api-Key"] = apiKey;
  else defaults.Authorization = "Bearer " + apiKey;
  const response = await fetch((google ? googleAPIEndpoint : openAIAPIEndpoint)(base, "models"), {
    headers: mergeHeaders(defaults, customHeaders, true),
    redirect: "error",
    signal: signal ?? AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("上游模型列表返回 HTTP " + response.status);
  const data = await response.json().catch(() => null);
  const items = google ? data?.models : data?.data;
  if (!Array.isArray(items)) throw new Error("上游模型列表格式无效");
  const models = items.flatMap(item => {
    const id = google ? item?.name?.replace(/^models\//, "") : item?.id;
    return typeof id === "string" && id.trim()
      ? [{ id: id.trim(), displayName: item.displayName ?? item.name, ownedBy: item.owned_by }]
      : [];
  });
  return { modelCount: models.length, models };
}

export function registerEphemeralLog(text: string, suggestedName = "raw-response.txt"): string {
  return registerVirtualText(text, suggestedName);
}
