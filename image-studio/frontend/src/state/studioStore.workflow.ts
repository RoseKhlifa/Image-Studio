import { supportsImageBackground } from "../../../../shared/kernel/requestModel.js";
import { buildSizeSelection, nearestSupportedAspect, normalizeResolutionSelection } from "../components/panel/sizeCapabilities";
import { normalizeEditKeep, toggleEditKeep, type EditKeepId } from "../lib/editKeep";
import { historyReferencePaths, referenceFileName } from "../lib/historyReferences";
import {
  addReferenceItem,
  defaultReferenceName,
  isReferenceLibraryFull,
  MAX_REFERENCE_ITEMS,
  readStoredReferenceLibrary,
  removeReferenceItem,
  touchReferenceItem,
  updateReferenceItem,
  writeStoredReferenceLibrary,
  type ReferenceCategory,
  type ReferenceItem,
} from "../lib/referenceLibrary";
import { findScenario } from "../lib/scenarios";
import { ImportImageFromB64, ReadImageAsBase64, RegisterImportedImageAsset } from "../platform/runtime/host";
import type { HistoryItem } from "../types/domain";
import { fileToBase64 } from "./studioStore.runtime";
import type { StudioState } from "./studioStore.types";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

const EDIT_KEEP_KEY = "gptcodex.editKeep";
// 从素材库往参考图里加的上限。上游对参考图的数量和体积都有限制，加太多会整单失败。
export const MAX_REFERENCE_SOURCES = 10;
const IMAGE_TYPE = /^image\/(png|jpe?g|webp|gif)$/;

// 收藏对话框要存的那张图：有路径就从路径读，只有 b64 就直接导入。
export type ReferenceSaveTarget = {
  path?: string;
  imageB64?: string;
  // 默认名字从提示词或文件名来。
  prompt?: string;
  fileName?: string;
};

// 缩略图地址在本次运行内缓存；missing 表示文件已经不在了。
export type ReferencePreview = { url: string; missing: boolean };

// 改图更稳和场景模板：图生图时保持不变的部分、常用参考图、场景入口。
export type WorkflowFields = {
  // 图生图时要求保持不变的部分，提交时拼进提示词（见 lib/editKeep.ts）。
  editKeep: EditKeepId[];
  references: ReferenceItem[];
  referencePreviews: Record<string, ReferencePreview>;
  referenceSaveTarget: ReferenceSaveTarget | null;
  referenceManagerOpen: boolean;
  referenceSaving: boolean;
};

export type WorkflowActions = {
  setEditKeep: (ids: EditKeepId[]) => void;
  toggleEditKeepId: (id: EditKeepId) => void;
  // 把一张图存进常用参考图。画布「更多」菜单和历史菜单都走这里。
  saveImageToReferences: (item: HistoryItem) => void;
  openReferenceSave: (target: ReferenceSaveTarget) => void;
  closeReferenceSave: () => void;
  confirmReferenceSave: (name: string, category: ReferenceCategory) => Promise<void>;
  addReferenceFromFile: (file: File) => Promise<void>;
  useReference: (item: ReferenceItem) => Promise<void>;
  // 把一条图生图记录用过的源图和参考图按原来的顺序放回输入框，换掉现在的。
  // 一张都用不了时返回 false，输入框不动。
  useHistoryReferences: (item: HistoryItem) => Promise<boolean>;
  updateReference: (id: string, patch: { name?: string; category?: ReferenceCategory }) => void;
  deleteReference: (id: string) => void;
  openReferenceManager: () => void;
  closeReferenceManager: () => void;
  ensureReferencePreviews: () => Promise<void>;
  markReferenceMissing: (id: string) => void;
  applyScenario: (id: string) => void;
};

export type WorkflowState = WorkflowFields & WorkflowActions;

function readStoredEditKeep(): EditKeepId[] {
  try {
    const raw = localStorage.getItem(EDIT_KEEP_KEY);
    return raw ? normalizeEditKeep(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function writeStoredEditKeep(ids: readonly EditKeepId[]): void {
  try {
    localStorage.setItem(EDIT_KEEP_KEY, JSON.stringify(ids));
  } catch {
    // 存储被禁用时，这次运行里照常生效。
  }
}

function newReferenceId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return `ref-${crypto.randomUUID()}`;
  } catch {
    // 老内核没有 randomUUID。
  }
  return `ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function extensionOf(name: string): string {
  const match = /\.([a-z0-9]{2,5})$/i.exec(name.trim());
  return match ? `.${match[1].toLowerCase()}` : ".png";
}

// 导入目录里的文件名：带上收藏时的名字，方便在文件夹里认出来。
function suggestedImportName(target: ReferenceSaveTarget, name: string): string {
  const extension = extensionOf(target.fileName || target.path || "");
  const stem = (name.trim() || "reference").replace(/[\\/:*?"<>|]+/g, "").slice(0, 24) || "reference";
  return `${stem}-${Date.now().toString(36)}${extension}`;
}

export function initialWorkflowState(): WorkflowFields {
  return {
    editKeep: readStoredEditKeep(),
    references: readStoredReferenceLibrary(),
    referencePreviews: {},
    referenceSaveTarget: null,
    referenceManagerOpen: false,
    referenceSaving: false,
  };
}

export function createWorkflowActions(store: StateAdapter): WorkflowActions {
  // 正在取缩略图的条目，避免两个界面同时打开时重复请求。
  const previewRequests = new Set<string>();

  function setPreview(id: string, preview: ReferencePreview) {
    store.setState((state) => ({ referencePreviews: { ...state.referencePreviews, [id]: preview } }));
  }

  function persistReferences(references: ReferenceItem[]) {
    writeStoredReferenceLibrary(references);
    store.setState({ references });
  }

  return {
    setEditKeep(ids) {
      const next = normalizeEditKeep(ids);
      writeStoredEditKeep(next);
      store.setState({ editKeep: next });
    },

    toggleEditKeepId(id) {
      const next = toggleEditKeep(store.getState().editKeep, id);
      writeStoredEditKeep(next);
      store.setState({ editKeep: next });
    },

    saveImageToReferences(item) {
      const path = item?.savedPath?.trim() ?? "";
      const imageB64 = item?.imageB64?.trim() ?? "";
      if (!path && !imageB64) {
        store.getState().pushToast("这张图还没有本地文件，先另存为再加入素材库", "warn");
        return;
      }
      store.setState({
        referenceSaveTarget: {
          path,
          imageB64,
          prompt: item.prompt ?? "",
          fileName: path ? path.split(/[\\/]/).pop() ?? "" : "",
        },
      });
    },

    openReferenceSave(target) {
      store.setState({ referenceSaveTarget: target });
    },

    closeReferenceSave() {
      store.setState({ referenceSaveTarget: null });
    },

    async confirmReferenceSave(name, category) {
      const state = store.getState();
      const target = state.referenceSaveTarget;
      if (!target || state.referenceSaving) return;
      if (isReferenceLibraryFull(state.references)) {
        state.pushToast(`素材库最多 ${MAX_REFERENCE_ITEMS} 条，先删掉一些再收藏`, "warn");
        return;
      }
      store.setState({ referenceSaving: true });
      try {
        // 复制一份到应用的导入目录：原图被删或移走，收藏还在。
        const imageB64 = target.imageB64?.trim() || (target.path ? await ReadImageAsBase64(target.path) : "");
        if (!imageB64) throw new Error("没有读到图片内容");
        const imported = await ImportImageFromB64(imageB64, suggestedImportName(target, name));
        const path = imported?.path?.trim() ?? "";
        if (!path) throw new Error("导入目录里没有生成文件");
        const item: ReferenceItem = {
          id: newReferenceId(),
          name: name.trim() || defaultReferenceName({ prompt: target.prompt, path, fileName: target.fileName }),
          category,
          path,
          createdAt: Date.now(),
        };
        if (imported.imageId) item.imageId = imported.imageId;
        if (imported.previewWidth) item.previewWidth = imported.previewWidth;
        if (imported.previewHeight) item.previewHeight = imported.previewHeight;
        const references = addReferenceItem(store.getState().references, item);
        writeStoredReferenceLibrary(references);
        store.setState((current) => ({
          references,
          referenceSaveTarget: null,
          referenceSaving: false,
          referencePreviews: imported.previewUrl
            ? { ...current.referencePreviews, [item.id]: { url: imported.previewUrl, missing: false } }
            : current.referencePreviews,
        }));
        store.getState().pushToast(`已加入素材库:${item.name}`, "success");
      } catch (error: any) {
        store.setState({ referenceSaving: false });
        // 文件对话框选的图不在应用目录里，宿主不让读，这种情况提示换个入口。
        const hint = !target.imageB64 && target.path ? "。这张图不在应用目录里，可以在素材库管理里用「从文件添加」" : "";
        store.getState().pushToast(`加入素材库失败:${error?.message ?? error}${hint}`, "error", 6000);
      }
    },

    async addReferenceFromFile(file) {
      if (!IMAGE_TYPE.test(file.type)) {
        store.getState().pushToast(`不支持的图片类型:${file.type || "(未知)"}，请用 PNG/JPG/WebP`, "warn");
        return;
      }
      try {
        // 浏览器层拿到的文件可以直接读成 b64，不受宿主托管目录的限制。
        const imageB64 = await fileToBase64(file);
        store.setState({ referenceSaveTarget: { imageB64, fileName: file.name } });
      } catch (error: any) {
        store.getState().pushToast(`读取图片失败:${error?.message ?? error}`, "error");
      }
    },

    async useReference(item) {
      const state = store.getState();
      const existing = state.sources;
      if (existing.some((source) => source.path === item.path)) {
        store.setState({ mode: "edit", errorMessage: null, errorCanRetry: false, errorRawPath: null });
        state.pushToast(`「${item.name}」已经在参考图里了`, "warn");
        return;
      }
      if (existing.length >= MAX_REFERENCE_SOURCES) {
        state.pushToast(`参考图最多 ${MAX_REFERENCE_SOURCES} 张，先移除一张再加`, "warn");
        return;
      }
      const ref = await RegisterImportedImageAsset(item.path).catch(() => null);
      if (!ref) {
        setPreview(item.id, { url: "", missing: true });
        state.pushToast(`「${item.name}」的文件不在了，可以在素材库管理里删掉这条`, "warn", 6000);
        return;
      }
      if (ref.previewUrl) setPreview(item.id, { url: ref.previewUrl, missing: false });
      // 取缩略图期间用户可能又改了参数，这里重新读一次。
      const fresh = store.getState();
      store.setState({
        sources: [...fresh.sources, {
          path: item.path,
          name: item.name,
          size: 0,
          previewUrl: ref.previewUrl,
          previewWidth: ref.previewWidth ?? item.previewWidth,
          previewHeight: ref.previewHeight ?? item.previewHeight,
        }],
        mode: "edit",
        editSourceMode: "manual",
        // 第一张图进来时跟随源图尺寸，和手选源图一致。
        size: fresh.sources.length === 0 ? "auto" : fresh.size,
        errorMessage: null,
        errorCanRetry: false,
        errorRawPath: null,
      });
      persistReferences(touchReferenceItem(store.getState().references, item.id, Date.now()));
      store.getState().pushToast(`已加入参考图:${item.name}`, "success");
    },

    async useHistoryReferences(item) {
      const paths = historyReferencePaths(item);
      if (paths.length === 0) return false;
      // 文件被删了，或者是旧记录里应用目录外的路径（读不了），这两种都跳过。
      const found = await Promise.all(paths.map(async (path) => {
        const ref = await RegisterImportedImageAsset(path).catch(() => null);
        return ref ? { path: ref.savedPath || path, ref } : null;
      }));
      const usable = found.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
      if (usable.length === 0) {
        store.getState().pushToast("这条记录的源图和参考图都用不了了：文件被移走，或者不在应用目录里", "warn", 6000);
        return false;
      }
      // 取缩略图期间用户可能又改了参数，这里重新读一次。
      const fresh = store.getState();
      store.setState({
        sources: usable.map(({ path, ref }) => ({
          path,
          name: referenceFileName(path),
          size: 0,
          previewUrl: ref.previewUrl,
          previewWidth: ref.previewWidth,
          previewHeight: ref.previewHeight,
        })),
        mode: "edit",
        editSourceMode: "manual",
        size: fresh.sources.length === 0 ? "auto" : fresh.size,
        errorMessage: null,
        errorCanRetry: false,
        errorRawPath: null,
      });
      const skipped = paths.length - usable.length;
      if (skipped > 0) {
        store.getState().pushToast(`已放回 ${usable.length} 张，另外 ${skipped} 张用不了（文件被移走，或者不在应用目录里）`, "warn", 6000);
      } else {
        store.getState().pushToast(`已把 ${usable.length} 张图放回输入框`, "success");
      }
      return true;
    },

    updateReference(id, patch) {
      persistReferences(updateReferenceItem(store.getState().references, id, patch));
    },

    deleteReference(id) {
      const references = removeReferenceItem(store.getState().references, id);
      writeStoredReferenceLibrary(references);
      store.setState((state) => {
        const previews = { ...state.referencePreviews };
        delete previews[id];
        return { references, referencePreviews: previews };
      });
    },

    openReferenceManager() {
      store.setState({ referenceManagerOpen: true });
    },

    closeReferenceManager() {
      store.setState({ referenceManagerOpen: false });
    },

    async ensureReferencePreviews() {
      const state = store.getState();
      const pending = state.references.filter((item) => !state.referencePreviews[item.id] && !previewRequests.has(item.id));
      if (pending.length === 0) return;
      for (const item of pending) previewRequests.add(item.id);
      await Promise.all(pending.map(async (item) => {
        try {
          const ref = await RegisterImportedImageAsset(item.path);
          const url = ref?.previewUrl || ref?.fullUrl || "";
          setPreview(item.id, url ? { url, missing: false } : { url: "", missing: true });
        } catch {
          // 文件被删掉或移走了，显示占位，让用户能删掉这条。
          setPreview(item.id, { url: "", missing: true });
        } finally {
          previewRequests.delete(item.id);
        }
      }));
    },

    markReferenceMissing(id) {
      setPreview(id, { url: "", missing: true });
    },

    applyScenario(id) {
      const scenario = findScenario(id);
      if (!scenario) return;
      const state = store.getState();
      const capability = { apiMode: state.apiMode, requestPolicy: state.requestPolicy, imageModelID: state.imageModelID };

      state.setField("mode", scenario.mode);
      if (scenario.mode === "edit" && scenario.sizeMode === "followSource") {
        // 跟着源图的比例，只定分辨率档位（和参数面板里的「按源图比例」一个开关）。
        state.setField("editAutoAspectResolution", normalizeResolutionSelection(scenario.resolution, capability) as typeof scenario.resolution);
      } else {
        state.setField("editAutoAspectResolution", "");
        // 比例和分辨率都按当前模型的能力收口：比例换成模型有的最接近的那个
        // （gpt-image-1 没有 16:9，就出 3:2），分辨率在 buildSizeSelection 里收。
        const aspect = scenario.aspect === "auto" ? "auto" : nearestSupportedAspect(scenario.aspect, capability);
        state.setField("size", buildSizeSelection(aspect, scenario.resolution, capability, state.customAspectRatios));
      }
      state.setField("outputFormat", scenario.outputFormat);

      const transparentBlocked = scenario.background === "transparent" && !supportsImageBackground(state.imageModelID);
      state.setField("background", transparentBlocked ? "auto" : scenario.background);
      // 文生图不拼保持项，这时别动用户自己存的选择。
      if (scenario.mode === "edit" && scenario.keep.length > 0) store.getState().setEditKeep([...scenario.keep]);
      state.setField("prompt", scenario.prompt);

      const hasImage = state.sources.length > 0 || state.currentImage !== null;
      if (scenario.needsImage && !hasImage) {
        store.getState().pushToast(`「${scenario.name}」需要先添加图片:点输入框上方的 + 选图,或把图片拖进窗口`, "warn", 6000);
      } else {
        store.getState().pushToast(`已套用场景「${scenario.name}」,把【】里的内容换成你的要求`, "success");
      }
      if (transparentBlocked) {
        store.getState().pushToast("当前模型不支持透明背景,已改成自动;需要透明底请换 GPT Image 模型", "warn", 6000);
      }
    },
  };
}
