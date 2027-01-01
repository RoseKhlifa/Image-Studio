import { batchProcessEnabledFor } from "./submitInput";
import {
  canMoveImagesToTrash,
  ChooseBatchInputDir,
  ListBatchInputImages,
  MoveImagesToTrash,
  ChooseBatchInputFiles,
  OpenImageDialog,
  ImportImageFromB64,
  ReadImageAsBase64,
  RegisterImportedImageAsset,
  SaveImageAs,
  SaveImagePathAs,
} from "../platform/runtime/host";
import { saveHistoryItemAs } from "../lib/saveResultImage";
import { saveImageForPlatform } from "../platform/android/bridge";
import { historyReferencePaths, regenerateBlockReason, regenerateUnusableMessage } from "../lib/historyReferences";
import { readRuntimePlatformState } from "../platform";
import { base64ToBlob } from "../lib/images";
import { normalizeGIFFrameCount, normalizeGIFFrameDurationMs } from "../../../../shared/kernel/requestModel.js";
import { clearHistoryStorage, persistHistoryItem, removeHistoryItem, removeHistoryItems } from "../lib/storage";
import { readEmbeddedImageParams, readEmbeddedImageParamsFromBase64, type EmbeddedImageParams } from "../lib/pngParams";
import { embeddedParamsPatch, hasRestorableParams, modelMismatchNote } from "../lib/embeddedParamsRestore";
import type { BatchProcessSourceImage, HistoryItem, SourceImage } from "../types/domain";
import type { StudioState, SubmitRunOptions } from "./studioStore.types";
import {
  ensureFullHistoryItem,
  fileToBase64,
  materializeHistoryItem,
  toPreviewOnlyHistoryItem,
  withMediaAssetRef,
} from "./studioStore.runtime";
import { patchWorkspaceRuntime } from "./workspaceRuntime";
import { genId } from "./studioStore.shared";
import { buildHistoryCleanupPatch, waitForActiveHistoryLoad } from "./historyCleanup";
import { resolveHistoryReferenceSources } from "./historyReferenceSources";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

export async function appendSourceImages(store: StateAdapter, images: SourceImage[], workspaceId?: string) {
  const { sources, size } = store.getState();
  const seen = new Set(sources.map(source => source.path));
  const added = images.filter(({ path }) => {
    if (!path || seen.has(path)) return false;
    seen.add(path);
    return true;
  });
  const patch = { mode: "edit" as const, errorMessage: null, errorCanRetry: false, errorRawPath: null };
  if (!added.length) {
    if (images.length) store.setState(patch);
    return;
  }
  store.setState({ ...patch, sources: [...sources, ...added], editSourceMode: "manual", size: sources.length ? size : "auto" });
  const params = await readParamsFromPath(added[0].path);
  if (!workspaceId || store.getState().activeWorkspaceId === workspaceId) offerEmbeddedParams(store, params);
}

function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

// 导入的图里带着生成参数时，弹一个带「还原参数」按钮的 toast。
// 图照常进输入框，参数要不要用由用户点。
function offerEmbeddedParams(store: StateAdapter, params: EmbeddedImageParams | null): void {
  const patch = embeddedParamsPatch(params);
  if (!hasRestorableParams(patch)) return;
  const note = modelMismatchNote(params, store.getState().imageModelID);
  store.getState().pushToast(
    note ? `这张图带着生成参数（${note}）` : "这张图带着生成参数",
    "info",
    12000,
    {
      label: "还原参数",
      onClick: () => {
        // 只改参数：不动模式，也不动刚放进输入框的图。
        store.setState(patch as Partial<StudioState>);
        if (patch.outputFormat === "gif") {
          store.setState({
            frameCount: normalizeGIFFrameCount(store.getState().frameCount),
            frameDurationMs: normalizeGIFFrameDurationMs(store.getState().frameDurationMs),
          });
        }
        store.getState().pushToast("已还原这张图的生成参数", "success");
      },
    },
  );
}

// 读一张本地图里带的生成参数。读不出来就返回 null，绝不影响导入本身。
async function readParamsFromPath(path: string): Promise<EmbeddedImageParams | null> {
  if (!path || !/\.png$/i.test(path)) return null;
  try {
    const b64 = await ReadImageAsBase64(path);
    return b64 ? readEmbeddedImageParamsFromBase64(b64) : null;
  } catch {
    return null;
  }
}

function buildSourceCanvasItem(
  source: SourceImage,
  ref?: {
    imageId?: string;
    savedPath?: string;
    thumbPath?: string;
    previewUrl?: string;
    fullUrl?: string;
    previewWidth?: number;
    previewHeight?: number;
  } | null,
): HistoryItem {
  const baseItem: HistoryItem = {
    id: `source-preview:${source.path}`,
    prompt: `(参考图)${source.name}`,
    mode: "edit",
    size: "auto",
    quality: "medium",
    createdAt: Date.now(),
    savedPath: source.path,
    previewUrl: source.previewUrl,
    imageB64: source.previewUrl ? undefined : source.imageB64,
    imageBlob: source.previewUrl ? null : (source.imageBlob ?? null),
    previewBlob: source.previewUrl ? null : (source.imageBlob ?? null),
    previewOnly: true,
  };
  if (!ref) return baseItem;
  return {
    ...withMediaAssetRef(baseItem, ref),
    imageB64: ref.fullUrl || ref.imageId ? undefined : baseItem.imageB64,
    imageBlob: ref.fullUrl || ref.imageId ? null : baseItem.imageBlob,
    previewBlob: ref.fullUrl || ref.imageId ? null : baseItem.previewBlob,
    previewOnly: !(ref.fullUrl || ref.imageId),
  };
}

export function createImageActions(store: StateAdapter) {
  function mapBatchSource(source: {
    path: string;
    name: string;
    size: number;
    width?: number;
    height?: number;
    previewUrl?: string;
    previewWidth?: number;
    previewHeight?: number;
  }): BatchProcessSourceImage {
    return {
      path: source.path,
      name: source.name,
      size: source.size,
      width: source.width,
      height: source.height,
      previewUrl: source.previewUrl,
      previewWidth: source.previewWidth,
      previewHeight: source.previewHeight,
    };
  }

  function updateBatch(state: StudioState, patch: Partial<StudioState["batchProcess"]>, activate = true) {
    const selection = {
      mode: activate ? "edit" as const : state.mode,
      editSourceMode: activate ? "batch" as const : state.editSourceMode,
      batchProcess: { ...state.batchProcess, ...patch },
    };
    return {
      ...selection,
      workspaces: state.workspaces.map((workspace) => workspace.id === state.activeWorkspaceId
        ? { ...workspace, ...selection } : workspace),
      errorMessage: null,
      errorCanRetry: false,
      errorRawPath: null,
    };
  }

  return {
    async selectSourceImage() {
      try {
        const res = await OpenImageDialog();
        if (!res || !res.path) return;
        const baseName = res.name || (res.path.split(/[\\/]/).pop() ?? res.path);
        await appendSourceImages(store, [{
          path: res.path,
          name: baseName,
          size: res.size,
          imageB64: res.imageB64 || undefined,
          imageBlob: res.imageB64 ? base64ToBlob(res.imageB64) : null,
          previewUrl: res.previewUrl,
          previewWidth: res.previewWidth,
          previewHeight: res.previewHeight,
        }]);
      } catch (error: any) {
        store.setState({ errorMessage: `选择图片失败:${error?.message ?? error}`, errorCanRetry: false, errorRawPath: null });
      }
    },

    removeSource(index: number) {
      const next = store.getState().sources.filter((_, i) => i !== index);
      store.setState({ sources: next, mode: next.length > 0 ? "edit" : "generate", editSourceMode: "manual" });
    },

    clearSources() {
      store.setState({ sources: [], mode: "generate", editSourceMode: "manual" });
    },

    reorderSources(from: number, to: number) {
      const list = [...store.getState().sources];
      if (from < 0 || from >= list.length || to < 0 || to >= list.length) return;
      const [moved] = list.splice(from, 1);
      list.splice(to, 0, moved);
      store.setState({ sources: list });
    },

    async viewSourceOnCanvas(index: number) {
      const source = store.getState().sources[index];
      if (!source) return;
      const ref = await RegisterImportedImageAsset(source.path).catch(() => null);
      const item = buildSourceCanvasItem(source, ref);
      store.setState({ mode: "edit", errorMessage: null, errorCanRetry: false, errorRawPath: null });
      store.getState().setField("currentImage", item);
    },

    async compareSourceOnCanvas(index: number) {
      const state = store.getState();
      const source = state.sources[index];
      if (!source) return;
      if (!state.currentImage) {
        state.pushToast("先在画布显示结果图后再对比参考图", "warn");
        return;
      }
      if (state.compareB?.savedPath === source.path) {
        state.setCompareB(null);
        return;
      }
      const ref = await RegisterImportedImageAsset(source.path).catch(() => null);
      const item = buildSourceCanvasItem(source, ref);
      store.setState({ mode: "edit", errorMessage: null, errorCanRetry: false, errorRawPath: null });
      await state.setCompareB(item);
    },

    async reuseAsSource(item: HistoryItem, originHistoryId?: string) {
      let localItem = await materializeHistoryItem(item, {
        setState: (fn) => store.setState((state) => fn(state)),
      }).catch((e: any) => {
        store.setState({ errorMessage: `源图准备失败:${e?.message ?? e}`, errorCanRetry: false, errorRawPath: null });
        return null;
      });
      if (!localItem?.savedPath) return;
      const savedPath = localItem.savedPath;
      if (!localItem.previewUrl && !localItem.previewBlob && !localItem.imageB64) {
        const ref = await RegisterImportedImageAsset(savedPath).catch(() => null);
        if (ref) localItem = withMediaAssetRef(localItem, ref);
      }
      const baseName = savedPath.split(/[\\/]/).pop() ?? "source.png";
      const existing = store.getState().sources;
      const alreadyIn = existing.some((source) => source.path === savedPath);
      store.setState({
        mode: "edit",
        editSourceMode: "manual",
        currentImage: toPreviewOnlyHistoryItem(localItem),
        resultGridOpen: false,
        maskDataURL: null,
        maskTargetPath: null,
        strokes: [],
        annotations: [],
        selectedAnnotationId: null,
        undoStack: [],
        redoStack: [],
        sources: alreadyIn
          ? (originHistoryId ? existing.map(source => source.path === savedPath ? { ...source, originHistoryId } : source) : existing)
          : [...existing, {
              ...(originHistoryId ? { originHistoryId } : {}),
              path: savedPath,
              name: baseName,
              size: 0,
              imageBlob: localItem.previewUrl ? null : (localItem.previewBlob ?? localItem.imageBlob ?? null),
              imageB64: localItem.previewUrl ? undefined : localItem.imageB64,
              previewUrl: localItem.previewUrl,
              previewWidth: localItem.previewWidth,
              previewHeight: localItem.previewHeight,
            }],
        size: alreadyIn || existing.length > 0 ? store.getState().size : "auto",
      });
    },

    applyHistoryParams(item: HistoryItem) {
      const patch: Partial<StudioState> = {
        prompt: item.prompt ?? "",
        mode: item.mode,
        size: item.size,
        quality: item.quality,
        editAutoAspectResolution: "",
      };
      if (item.seed !== undefined) patch.seed = item.seed;
      if (item.negativePrompt !== undefined) patch.negativePrompt = item.negativePrompt;
      if (item.background !== undefined) patch.background = item.background;
      if (item.outputCompression !== undefined) patch.outputCompression = item.outputCompression;
      if (item.inputFidelity !== undefined) patch.inputFidelity = item.inputFidelity;
      if (item.imageStyle !== undefined) patch.imageStyle = item.imageStyle;
      if (item.moderation !== undefined) patch.moderation = item.moderation;
      if (item.styleTag !== undefined) patch.styleTag = item.styleTag;
      if (item.outputFormat) patch.outputFormat = item.outputFormat;
      if (item.outputFormat === "gif") {
        patch.frameCount = normalizeGIFFrameCount(item.frameCount);
        patch.frameDurationMs = normalizeGIFFrameDurationMs(item.frameDurationMs);
      }
      store.setState(patch);
      store.getState().pushToast("已应用此图的参数到控制台", "success");
    },

    async regenerateFromHistory(item: HistoryItem, run?: SubmitRunOptions) {
      const live = store.getState();
      if (live.promptLists?.[live.activeWorkspaceId]) {
        live.pushToast("请先退出提示词列表，再从历史重新生成。", "warn");
        return;
      }
      // 图生图记录按它当时发出去的那组源图重新生成，不用输入框里现在的图。
      const paths = historyReferencePaths(item);
      if (run?.chat && !paths.length) {
        if (item.mode === "edit") {
          store.getState().pushToast("找不到原来的参考图，请重新添加", "warn");
          return;
        }
        store.setState({ sources: [], editSourceMode: "manual" });
      }
      if (paths.length > 0) {
        const state = store.getState();
        if (state.isRunning) {
          state.pushToast("还在生成，等这一轮结束再重新生成", "warn");
          return;
        }
        const blocked = regenerateBlockReason(state, paths[0]);
        if (blocked) {
          state.pushToast(blocked, "warn", 6000);
          return;
        }
        const sources = await resolveHistoryReferenceSources(paths);
        if (sources.length < paths.length) {
          const runtime = readRuntimePlatformState();
          store.getState().pushToast(
            regenerateUnusableMessage(paths.length - sources.length, {
              isAndroid: runtime.isAndroid,
              canPutBack: runtime.isWindows || runtime.platform === "macos",
            }),
            "warn",
            8000,
          );
          return;
        }
        // 手动来源：开着批量目录处理时也只发这几张，不会跑整个目录。
        if (run?.workspaceId && store.getState().activeWorkspaceId !== run.workspaceId) return;
        if (run?.chat?.parentItemId) sources[0].originHistoryId = run.chat.parentItemId;
        store.setState({ sources, editSourceMode: "manual" });
        if (!(item.sourcePaths?.length)) {
          store.getState().pushToast("这条是旧记录，只记了第一张源图，这次只用它", "info");
        }
      }
      this.applyHistoryParams(item);
      await Promise.resolve();
      if (run) await store.getState().submit(run);
      else await store.getState().submit();
    },

    async deleteHistoryItem(id: string) {
      await removeHistoryItem(id);
      const currentBefore = store.getState().currentImage;
      const wasCurrent = currentBefore?.id === id;
      const nextBatch = store.getState().batchResults.filter((entry) => entry.id !== id);
      const patch: Partial<StudioState> = { batchResults: nextBatch };
      if (wasCurrent) patch.currentImage = null;
      if (nextBatch.length <= 1) patch.resultGridOpen = false;
      store.setState((state) => ({
        history: state.history.filter((entry) => entry.id !== id),
        ...(patch as any),
        workspaces: patchWorkspaceRuntime(state.workspaces, state.activeWorkspaceId, {
          currentImageId: wasCurrent ? null : currentBefore?.id ?? null,
          batchResultIds: nextBatch.map((entry) => entry.id),
          resultGridOpen: nextBatch.length > 1 && (patch.resultGridOpen ?? state.resultGridOpen),
        }),
      }));
      store.getState().onHistoryChanged?.("delete");
    },

    // 批量删除。删记录的部分和单条删除一样（只删记录，不动文件），多的只有可选的
    // 「把原图移到回收站」：移不动的逐个报告，不影响删记录。
    async deleteHistoryItems(ids: string[], options?: { moveFilesToTrash?: boolean }) {
      const wanted = Array.from(new Set(ids.filter((id) => typeof id === "string" && !!id.trim())));
      if (wanted.length === 0) return { removed: 0, trashed: 0, trashFailures: [] };
      const idSet = new Set(wanted);
      const before = store.getState();
      // 先把路径收起来：记录删掉以后就找不到它们了。
      const paths = options?.moveFilesToTrash
        ? before.history
          .filter((entry) => idSet.has(entry.id))
          .map((entry) => entry.savedPath)
          .filter((path): path is string => !!path && !path.startsWith("memory://"))
        : [];

      await removeHistoryItems(wanted);

      const currentBefore = before.currentImage;
      const wasCurrent = !!currentBefore && idSet.has(currentBefore.id);
      const nextBatch = store.getState().batchResults.filter((entry) => !idSet.has(entry.id));
      const patch: Partial<StudioState> = { batchResults: nextBatch };
      if (wasCurrent) patch.currentImage = null;
      if (nextBatch.length <= 1) patch.resultGridOpen = false;
      // 对比图也在被删的这批里时一起退出对比。
      const compare = store.getState().compareB;
      if (compare && idSet.has(compare.id)) patch.compareB = null;
      store.setState((state) => ({
        history: state.history.filter((entry) => !idSet.has(entry.id)),
        ...(patch as any),
        workspaces: patchWorkspaceRuntime(state.workspaces, state.activeWorkspaceId, {
          currentImageId: wasCurrent ? null : currentBefore?.id ?? null,
          batchResultIds: nextBatch.map((entry) => entry.id),
          resultGridOpen: nextBatch.length > 1 && (patch.resultGridOpen ?? state.resultGridOpen),
        }),
      }));

      store.getState().onHistoryChanged?.("delete");
      let trashed = 0;
      const trashFailures: string[] = [];
      if (paths.length > 0 && canMoveImagesToTrash()) {
        try {
          const results = await MoveImagesToTrash(paths);
          for (const result of results) {
            if (result?.ok) trashed += 1;
            else trashFailures.push(`${fileNameOf(result?.path ?? "")}:${result?.error || "移到回收站失败"}`);
          }
        } catch (error: any) {
          // 整个调用都失败了（宿主不支持之类）：记录已经删了，这里只报回收站没成。
          trashFailures.push(error?.message ?? String(error));
        }
      }
      return { removed: wanted.length, trashed, trashFailures };
    },

    // 加星 / 取消星标。写回存储用的是「整条存回去」那条路（数据库 INSERT OR REPLACE，
    // IndexedDB put），所以不用额外的「更新一条」接口。
    async toggleHistoryStar(id: string) {
      const target = store.getState().history.find((entry) => entry.id === id);
      if (!target) return false;
      const starred = !target.starred;
      const updated: HistoryItem = { ...target, starred };
      const apply = (entry: HistoryItem) => (entry.id === id ? { ...entry, starred } : entry);
      store.setState((state) => ({
        history: state.history.map(apply),
        batchResults: state.batchResults.map(apply),
        currentImage: state.currentImage?.id === id ? { ...state.currentImage, starred } : state.currentImage,
        compareB: state.compareB?.id === id ? { ...state.compareB, starred } : state.compareB,
        resultDetail: state.resultDetail?.id === id ? { ...state.resultDetail, starred } : state.resultDetail,
      }));
      try {
        await persistHistoryItem(updated);
      } catch (error: any) {
        // 存不住就退回原状，不要让界面显示一个没存上的星标。
        const revert = (entry: HistoryItem) => (entry.id === id ? { ...entry, starred: target.starred } : entry);
        store.setState((state) => ({
          history: state.history.map(revert),
          batchResults: state.batchResults.map(revert),
          currentImage: state.currentImage?.id === id ? { ...state.currentImage, starred: target.starred } : state.currentImage,
          compareB: state.compareB?.id === id ? { ...state.compareB, starred: target.starred } : state.compareB,
          resultDetail: state.resultDetail?.id === id ? { ...state.resultDetail, starred: target.starred } : state.resultDetail,
        }));
        store.getState().pushToast(`${starred ? "加星标" : "取消星标"}失败:${error?.message ?? error}`, "error");
        return target.starred === true;
      }
      return starred;
    },

    async clearHistory() {
      await waitForActiveHistoryLoad(store.getState);
      const before = store.getState();
      const loadedIDs = before.history.map((item) => item.id);
      store.setState({ historyHasMore: false, historyLoading: true });
      try {
        const storedIDs = await clearHistoryStorage();
        const clearedIDs = new Set([...loadedIDs, ...storedIDs]);
        store.setState((state) => buildHistoryCleanupPatch(state, clearedIDs));
        store.getState().onHistoryChanged?.("clear");
        return clearedIDs.size;
      } catch (error) {
        store.setState({
          historyHasMore: before.historyHasMore,
          historyLoading: before.historyLoading,
          historyCursor: before.historyCursor,
        });
        throw error;
      }
    },

    async saveCurrentImageAs() {
      const current = store.getState().currentImage;
      if (!current) return;
      const outputFormat = current.outputFormat || "png";
      const extension = outputFormat === "jpeg" ? "jpg" : outputFormat;
      const suggested = `image-${current.mode}-${current.id.slice(0, 8)}.${extension}`;
      try {
        if (readRuntimePlatformState().isAndroid) {
          if (await saveHistoryItemAs(current)) store.getState().pushToast("已保存到相册", "success");
          return;
        }
        const saved = current.savedPath
          ? await SaveImagePathAs(current.savedPath, suggested)
          : await saveImageForPlatform((await ensureFullHistoryItem(current, {
              setState: (fn) => store.setState((state) => fn(state)),
            }))?.imageB64 ?? "", suggested, SaveImageAs);
        if (saved) store.getState().pushToast(`已保存:${saved.split(/[\\/]/).pop()}`, "success");
      } catch (e: any) {
        const msg = `保存失败:${e?.message ?? e}`;
        store.setState({ errorMessage: msg, errorCanRetry: false, errorRawPath: null });
        store.getState().pushToast(msg, "error");
      }
    },

    async importImageFile(file: File) {
      try {
        if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) {
          store.setState({ errorMessage: `不支持的图片类型:${file.type || "(未知)"},请用 PNG/JPG/WebP/GIF`, errorCanRetry: false, errorRawPath: null });
          return;
        }
        const b64 = await fileToBase64(file);
        const result = await ImportImageFromB64(b64, file.name);
        const ref = await RegisterImportedImageAsset(result.path).catch(() => null);
        const legacyB64 = result.previewUrl || ref?.previewUrl ? "" : (result.imageB64 || b64);
        const legacyBlob = legacyB64 ? base64ToBlob(legacyB64) : null;
        const transientItem: HistoryItem = {
          id: genId(),
          imageB64: legacyB64 || undefined,
          imageBlob: null,
          previewBlob: legacyBlob,
          prompt: `(导入)${file.name}`,
          mode: "edit",
          size: "1024x1024",
          quality: "medium",
          createdAt: Date.now(),
          savedPath: result.path,
        };
        const importedItem = ref ? withMediaAssetRef(transientItem, ref) : transientItem;
        const existingSources = store.getState().sources;
        const alreadyIn = existingSources.some((source) => source.path === result.path);
        store.setState({
          currentImage: ref ? { ...importedItem, previewOnly: true } : importedItem,
          batchResults: [],
          resultGridOpen: false,
          maskDataURL: null,
          maskTargetPath: null,
          strokes: [],
          annotations: [],
          selectedAnnotationId: null,
          undoStack: [],
          redoStack: [],
          mode: "edit",
          editSourceMode: "manual",
          size: alreadyIn || existingSources.length > 0 ? store.getState().size : "auto",
          sources: alreadyIn
            ? existingSources
            : [...existingSources, {
                path: result.path,
                name: file.name,
                size: file.size,
                imageBlob: legacyBlob,
                imageB64: legacyB64 || undefined,
                previewUrl: importedItem.previewUrl,
                previewWidth: importedItem.previewWidth,
                previewHeight: importedItem.previewHeight,
          }],
          errorMessage: null,
          errorCanRetry: false,
          errorRawPath: null,
        });
        // 图已经进输入框了，再看它有没有带参数。拖入和粘贴都走这里。
        if (file.type === "image/png") {
          const bytes = await file.arrayBuffer().then(
            (buffer) => new Uint8Array(buffer),
            () => null,
          );
          if (bytes) offerEmbeddedParams(store, readEmbeddedImageParams(bytes));
        }
      } catch (e: any) {
        store.setState({ errorMessage: `导入失败:${e?.message ?? e}`, errorCanRetry: false, errorRawPath: null });
      }
    },

    async chooseBatchInputDir() {
      try {
        const result = await ChooseBatchInputDir();
        if (!result?.directory) return false;
        store.setState((state) => updateBatch(state, {
          enabled: true,
          inputDir: result.directory,
          discoveredSources: result.images.map(mapBatchSource),
        }));
        return true;
      } catch (error: any) {
        store.setState({ errorMessage: `选择批处理目录失败:${error?.message ?? error}`, errorCanRetry: false, errorRawPath: null });
        return false;
      }
    },

    async chooseBatchInputFiles() {
      try {
        const result = await ChooseBatchInputFiles();
        if (!result?.files?.length) return false;
        store.setState((state) => {
          const active = batchProcessEnabledFor(state);
          const existing = new Map((active ? state.batchProcess.discoveredSources : []).map((item) => [item.path, item]));
          for (const file of result.files) {
            existing.set(file.path, mapBatchSource(file));
          }
          return updateBatch(state, {
            enabled: true,
            inputDir: active ? state.batchProcess.inputDir : "",
            discoveredSources: Array.from(existing.values()),
          });
        });
        return true;
      } catch (error: any) {
        store.setState({ errorMessage: `选择批处理图片失败:${error?.message ?? error}`, errorCanRetry: false, errorRawPath: null });
        return false;
      }
    },

    async refreshBatchInputDir() {
      const { batchProcess } = store.getState();
      if (!batchProcess.inputDir.trim()) return;
      try {
        const result = await ListBatchInputImages(batchProcess.inputDir);
        store.setState((state) => state.batchProcess !== batchProcess ? {} : updateBatch(state, {
          inputDir: result.directory || batchProcess.inputDir,
          discoveredSources: result.images.map(mapBatchSource),
        }, false));
      } catch (error: any) {
        store.setState({ errorMessage: `刷新批处理目录失败:${error?.message ?? error}`, errorCanRetry: false, errorRawPath: null });
      }
    },
  };
}
