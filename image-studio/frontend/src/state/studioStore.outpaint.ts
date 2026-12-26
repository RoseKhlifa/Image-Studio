import { batchProcessEnabledFor } from "./submitInput";
import { ImportImageFromB64, ReadImageAsBase64, RegisterImportedImageAsset } from "../platform/runtime/host";
import { base64ToBlob, dataURLFromBase64, historyFullSrc } from "../lib/images";
import {
  emptyOutpaintInsets,
  insetsForCanvas,
  isOutpaintEmpty,
  minimalCanvasForRatio,
  normalizeOutpaintInsets,
  outpaintCanvasSize,
  outpaintFeatherWidth,
  outpaintRatioValue,
  planOutpaint,
  renderOutpaintBaseImage,
  renderOutpaintMaskDataURL,
  clampOutpaintCanvas,
  OUTPAINT_DEFAULT_PROMPT,
  type OutpaintAnchor,
  type OutpaintCapability,
  type OutpaintInsets,
  type OutpaintPlan,
  type OutpaintRatioPreset,
  type OutpaintSize,
} from "../lib/outpaint";
import { genId, loadImageDims, stripDataURLPrefix } from "./studioStore.shared";
import { withMediaAssetRef } from "./studioStore.runtime";
import type { HistoryItem, SourceImage } from "../types/domain";
import type { StudioState, UndoEntry } from "./studioStore.types";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

// 扩图：把画布图放进更大的画框，新增的边由上游补全，原图部分保持不变。
// 画框只在前端拼成一张更大的底图，提交走的还是现有的蒙版流程：蒙版内（原图）
// 由后端按蒙版贴回原像素，蒙版外（新增的边）用生成结果。
export type OutpaintDraft = {
  // 原图的像素尺寸，画框的几何都按它算。
  image: OutpaintSize;
  insets: OutpaintInsets;
  ratio: OutpaintRatioPreset;
  anchor: OutpaintAnchor;
  // 接缝处是否在原图里留几像素过渡带。
  feather: boolean;
  // 进扩图之前用的工具，取消时回到它。
  previousTool: "pan" | "mask" | "annotate";
};

export type OutpaintFields = {
  outpaintDraft: OutpaintDraft | null;
  outpaintBusy: boolean;
};

export type OutpaintActions = {
  activateOutpaintTool: () => Promise<boolean>;
  setOutpaintRatio: (preset: OutpaintRatioPreset) => void;
  setOutpaintAnchor: (anchor: OutpaintAnchor) => void;
  setOutpaintInsets: (insets: OutpaintInsets) => void;
  // 拖完一次画框:把框对齐到出图比例上。
  commitOutpaintInsets: () => void;
  setOutpaintFeather: (on: boolean) => void;
  cancelOutpaint: () => void;
  confirmOutpaint: () => Promise<void>;
};

export type OutpaintState = OutpaintFields & OutpaintActions;

export function initialOutpaintState(): OutpaintFields {
  return { outpaintDraft: null, outpaintBusy: false };
}

// 画框和出图尺寸要用同一个比例，所以两边都从这里拿方案。
export type OutpaintPlanInput = Pick<
  StudioState,
  "outpaintDraft" | "apiMode" | "requestPolicy" | "imageModelID" | "customAspectRatios"
>;

export function outpaintCapabilityFrom(state: OutpaintPlanInput): OutpaintCapability {
  return { apiMode: state.apiMode, requestPolicy: state.requestPolicy, imageModelID: state.imageModelID };
}

export function outpaintPlanFor(state: OutpaintPlanInput): OutpaintPlan | null {
  const draft = state.outpaintDraft;
  if (!draft) return null;
  return planOutpaint({
    image: draft.image,
    insets: draft.insets,
    anchor: draft.anchor,
    capability: outpaintCapabilityFrom(state),
    customRatios: state.customAspectRatios,
  });
}

// 和蒙版一样的限制：这两家上游没有蒙版参数，批量目录处理也用不了单图蒙版。
export function outpaintBlockedReason(state: Pick<StudioState, "provider" | "mode" | "editSourceMode" | "batchProcess">): string | undefined {
  if (state.provider === "google") return "Google Interactions 不支持 OpenAI 蒙版参数";
  if (state.provider === "grok") return "Grok Imagine 不支持 OpenAI 蒙版参数";
  if (batchProcessEnabledFor(state)) return "批量目录处理不支持扩图";
  return undefined;
}

// 原图读一次就留着：确定扩图时还要用同一张图拼底图。
let sourceCache: { path: string; dataURL: string } | null = null;

async function readSourceDataURL(path: string): Promise<string> {
  if (sourceCache && sourceCache.path === path) return sourceCache.dataURL;
  const b64 = await ReadImageAsBase64(path);
  if (!b64) throw new Error("读取原图失败");
  const dataURL = dataURLFromBase64(b64);
  sourceCache = { path, dataURL };
  return dataURL;
}

// 画框的尺寸读数和拖动都在画布显示的那张图的坐标系里，所以先按画布用的图源
// 量尺寸；拿不到再去读磁盘上的原图。确定扩图时会按真实文件尺寸换算一次。
async function resolveImageSize(item: HistoryItem): Promise<OutpaintSize | null> {
  const source = historyFullSrc(item, null);
  if (source) {
    const decoded = await decodeImageSize(source);
    if (decoded) return decoded;
  }
  if (!item.savedPath) return null;
  const fromFile = await readSourceDataURL(item.savedPath)
    .then((dataURL) => loadImageDims(stripDataURLPrefix(dataURL)))
    .catch(() => null);
  return fromFile ? { width: fromFile.w, height: fromFile.h } : null;
}

function decodeImageSize(source: string): Promise<OutpaintSize | null> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const element = new Image();
    element.onload = () => resolve(element.naturalWidth > 0
      ? { width: element.naturalWidth, height: element.naturalHeight }
      : null);
    element.onerror = () => resolve(null);
    element.src = source;
  });
}

export function createOutpaintActions(store: StateAdapter): OutpaintActions {
  function patchDraft(patch: Partial<OutpaintDraft>) {
    const draft = store.getState().outpaintDraft;
    if (!draft) return;
    store.setState({ outpaintDraft: { ...draft, ...patch } });
  }

  // 画框得对齐这次真正会请求的尺寸的比例，否则后端把结果缩放回底图时会拉伸。
  // 画布上画的就是这个对齐之后的框，读数和最后出的图才是一回事。
  function settledInsets(insets: OutpaintInsets): OutpaintInsets {
    const state = store.getState();
    const draft = state.outpaintDraft;
    if (!draft) return insets;
    return planOutpaint({
      image: draft.image,
      insets,
      anchor: draft.anchor,
      capability: outpaintCapabilityFrom(state),
      customRatios: state.customAspectRatios,
    }).insets;
  }

  return {
    async activateOutpaintTool() {
      const state = store.getState();
      const item = state.currentImage;
      if (!item) return false;
      const blocked = outpaintBlockedReason(state);
      if (blocked) {
        state.pushToast(blocked, "warn");
        return false;
      }
      const image = await resolveImageSize(item);
      if (!image) {
        state.pushToast("无法读取当前画布图的尺寸，请先保存或重新导入这张图", "error");
        return false;
      }
      const current = store.getState();
      // 读尺寸期间换了图就不接着进扩图了。
      if (current.currentImage?.id !== item.id) return false;
      store.setState({
        tool: "outpaint",
        resultGridOpen: false,
        compareB: null,
        outpaintDraft: {
          image,
          insets: current.outpaintDraft?.image.width === image.width
            && current.outpaintDraft?.image.height === image.height
            ? current.outpaintDraft.insets
            : emptyOutpaintInsets(),
          ratio: "free",
          anchor: "center",
          feather: true,
          previousTool: current.tool === "outpaint" ? "pan" : current.tool,
        },
      });
      return true;
    },

    setOutpaintRatio(preset) {
      const draft = store.getState().outpaintDraft;
      if (!draft) return;
      if (preset === "free") {
        patchDraft({ ratio: preset });
        return;
      }
      // 选比例从原图重算：扩出来的边最少，也不会越点越大。
      const ratio = outpaintRatioValue(preset, draft.image);
      const canvas = clampOutpaintCanvas(draft.image, minimalCanvasForRatio(draft.image, ratio)).canvas;
      patchDraft({ ratio: preset, insets: settledInsets(insetsForCanvas(draft.image, canvas, draft.anchor)) });
    },

    setOutpaintAnchor(anchor) {
      const draft = store.getState().outpaintDraft;
      if (!draft) return;
      const canvas = outpaintCanvasSize(draft.image, draft.insets);
      patchDraft({ anchor, insets: insetsForCanvas(draft.image, canvas, anchor) });
    },

    setOutpaintInsets(insets) {
      const draft = store.getState().outpaintDraft;
      if (!draft) return;
      const next = normalizeOutpaintInsets(insets);
      if (
        next.top === draft.insets.top && next.right === draft.insets.right
        && next.bottom === draft.insets.bottom && next.left === draft.insets.left
        && draft.ratio === "free"
      ) return;
      // 手动拖过边之后比例就不再锁着了。拖的过程中不对齐出图比例，松手再说。
      patchDraft({ insets: next, ratio: "free" });
    },

    commitOutpaintInsets() {
      const draft = store.getState().outpaintDraft;
      if (!draft) return;
      patchDraft({ insets: settledInsets(draft.insets) });
    },

    setOutpaintFeather(on) {
      patchDraft({ feather: on });
    },

    cancelOutpaint() {
      const draft = store.getState().outpaintDraft;
      sourceCache = null;
      store.setState({ outpaintDraft: null, tool: draft?.previousTool ?? "pan" });
    },

    async confirmOutpaint() {
      const state = store.getState();
      const draft = state.outpaintDraft;
      if (!draft || state.outpaintBusy) return;
      const blocked = outpaintBlockedReason(state);
      if (blocked) {
        state.pushToast(blocked, "warn");
        return;
      }
      if (isOutpaintEmpty(draft.insets)) {
        state.pushToast("先把画框拖大，或者选一个比例", "warn");
        return;
      }
      const before = {
        currentImage: state.currentImage,
        sources: state.sources,
        mode: state.mode,
        editSourceMode: state.editSourceMode,
        editAutoAspectResolution: state.editAutoAspectResolution,
        prompt: state.prompt,
        maskDataURL: state.maskDataURL,
        maskTargetPath: state.maskTargetPath,
        maskVisible: state.maskVisible,
        strokes: state.strokes,
        annotations: state.annotations,
        selectedAnnotationId: state.selectedAnnotationId,
        tool: draft.previousTool,
      };
      store.setState({ outpaintBusy: true });
      try {
        // 先走现有的蒙版入口：它会把当前图落盘、注册预览，并把它设成主参考图。
        if (!await store.getState().activateMaskTool()) return;
        const basePath = store.getState().maskTargetPath;
        if (!basePath) throw new Error("没有可用的原图路径");
        const sourceDataURL = await readSourceDataURL(basePath);
        const natural = await loadImageDims(stripDataURLPrefix(sourceDataURL));
        const image: OutpaintSize = natural
          ? { width: natural.w, height: natural.h }
          : { ...draft.image };
        // 画布上量到的尺寸和真实文件不一致时，按比例换算用户拖出来的边。
        const scaled = scaleInsets(draft.insets, draft.image, image);
        const plan = planOutpaint({
          image,
          insets: scaled,
          anchor: draft.anchor,
          capability: outpaintCapabilityFrom(store.getState()),
          customRatios: store.getState().customAspectRatios,
        });
        if (isOutpaintEmpty(plan.insets)) throw new Error("当前画框没有要扩出来的区域");

        const render = await renderOutpaintBaseImage(sourceDataURL, plan.insets);
        const maskDataURL = renderOutpaintMaskDataURL({
          canvas: render.canvas,
          image: render.image,
          offset: render.offset,
          feather: draft.feather ? outpaintFeatherWidth(render.canvas) : 0,
        });
        const name = `outpaint-${render.canvas.width}x${render.canvas.height}.png`;
        const imported = await ImportImageFromB64(stripDataURLPrefix(render.dataURL), name);
        const ref = await RegisterImportedImageAsset(imported.path).catch(() => null);
        const inlineB64 = imported.previewUrl || ref?.previewUrl ? "" : stripDataURLPrefix(render.dataURL);
        const inlineBlob = inlineB64 ? base64ToBlob(inlineB64) : null;
        const baseItem: HistoryItem = {
          id: genId(),
          prompt: `(扩图)${name}`,
          mode: "edit",
          size: `${render.canvas.width}x${render.canvas.height}`,
          quality: store.getState().quality,
          createdAt: Date.now(),
          savedPath: imported.path,
          imageB64: inlineB64 || undefined,
          imageBlob: null,
          previewBlob: inlineBlob,
          previewUrl: imported.previewUrl,
          previewWidth: render.canvas.width,
          previewHeight: render.canvas.height,
        };
        const expandedItem: HistoryItem = {
          ...(ref ? withMediaAssetRef(baseItem, ref) : baseItem),
          // 请求尺寸按参考图比例算，这里必须是扩好的画框尺寸。
          previewWidth: render.canvas.width,
          previewHeight: render.canvas.height,
          previewOnly: !!ref,
        };
        const expandedSource: SourceImage = {
          path: imported.path,
          name,
          size: 0,
          imageBlob: inlineBlob,
          imageB64: inlineB64 || undefined,
          previewUrl: expandedItem.previewUrl,
          previewWidth: render.canvas.width,
          previewHeight: render.canvas.height,
        };
        const keptSources = store.getState().sources
          .filter((source) => source.path !== imported.path && source.path !== basePath);
        const after = {
          currentImage: expandedItem,
          sources: [expandedSource, ...keptSources],
          mode: "edit" as const,
          editSourceMode: "manual" as const,
          // 开着「按源图比例」出图，请求尺寸就一直跟着扩好的画框走，不会被拉伸。
          editAutoAspectResolution: plan.resolution,
          prompt: store.getState().prompt.trim() ? store.getState().prompt : OUTPAINT_DEFAULT_PROMPT,
          maskDataURL,
          maskTargetPath: imported.path,
          maskVisible: true,
          strokes: [],
          annotations: [],
          selectedAnnotationId: null,
          tool: "mask" as const,
        };
        const entry: UndoEntry = {
          label: "outpaint",
          undo: () => ({ ...before, outpaintDraft: null }),
          redo: () => ({ ...after, outpaintDraft: null }),
        };
        sourceCache = null;
        store.setState({
          ...after,
          outpaintDraft: null,
          batchResults: [],
          resultGridOpen: false,
          undoStack: [...store.getState().undoStack, entry],
          redoStack: [],
          errorMessage: null,
          errorCanRetry: false,
          errorRawPath: null,
        });
        const requested = plan.request
          ? `，出图 ${plan.request.width}×${plan.request.height}`
          : "";
        store.getState().pushToast(
          `已扩到 ${render.canvas.width}×${render.canvas.height}${requested}，直接点生成即可`,
          "success",
        );
      } catch (error: any) {
        store.setState({
          // 蒙版入口已经把工具切走了；失败时回到扩图，画框还在，可以重试或取消。
          ...(store.getState().outpaintDraft ? { tool: "outpaint" as const } : {}),
          errorMessage: `扩图失败：${error?.message ?? error}`,
          errorCanRetry: false,
          errorRawPath: null,
        });
      } finally {
        store.setState({ outpaintBusy: false });
      }
    },
  };
}

function scaleInsets(insets: OutpaintInsets, from: OutpaintSize, to: OutpaintSize): OutpaintInsets {
  if (from.width <= 0 || from.height <= 0) return normalizeOutpaintInsets(insets);
  if (from.width === to.width && from.height === to.height) return normalizeOutpaintInsets(insets);
  const scaleX = to.width / from.width;
  const scaleY = to.height / from.height;
  return normalizeOutpaintInsets({
    top: insets.top * scaleY,
    bottom: insets.bottom * scaleY,
    left: insets.left * scaleX,
    right: insets.right * scaleX,
  });
}
