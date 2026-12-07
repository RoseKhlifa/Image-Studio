// 图生图输入这一块里要碰原生服务的部分：
//   - prepareAnnotationGuide：画布上有标注时，生成「标注说明图」并存成导入图；
//   - setSourceRole：给参考图挑分工；
//   - buildReferenceBoard：把几张参考图拼成一张带 A、B、C 角标的参考板。
//
// 纯计算都在 src/lib/annotationGuide.ts、src/lib/sourceRoles.ts、
// src/lib/referenceBoard.ts 里，这里只管读图、落盘和改 store。
//
// 新生成放进 sources 的图一律带上 imageB64 和 imageBlob：安卓和浏览器预览走远程
// 内核，只认源图对象上的图片数据，不会按文件路径去读图。

import {
  annotationGuideFileName,
  renderAnnotationGuideDataURL,
} from "../lib/annotationGuide";
import { base64ToBlob, dataURLFromBase64 } from "../lib/images";
import {
  REFERENCE_BOARD_MAX_IMAGES,
  REFERENCE_BOARD_MIN_IMAGES,
  referenceBoardLetter,
  referenceBoardName,
  renderReferenceBoardDataURL,
} from "../lib/referenceBoard";
import { normalizeSourceRole, type SourceRoleId } from "../lib/sourceRoles";
import { sourceToDataURL } from "../lib/virtualHostStore";
import {
  ImportImageFromB64,
  ReadImageAsBase64,
  RegisterImportedImageAsset,
} from "../platform/runtime/host";
import type { Annotation, SourceImage } from "../types/domain";
import type { StudioState } from "./studioStore.types";
import { loadImageDims, stripDataURLPrefix } from "./studioStore.shared";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

/**
 * 把一张源图变成能画到画布上的 data URL。先用对象上带的图片数据（安卓、浏览器
 * 预览只有这个），再按路径读文件，最后退回预览地址。
 */
export async function resolveSourceImageDataURL(
  source: Pick<SourceImage, "path" | "name" | "imageB64" | "imageBlob" | "previewUrl"> | null | undefined,
): Promise<string> {
  if (!source) return "";
  const inline = await sourceToDataURL(source).catch(() => "");
  if (inline) return inline;
  const path = source.path?.trim() ?? "";
  if (path) {
    const b64 = (await ReadImageAsBase64(path).catch(() => ""))?.trim() ?? "";
    if (b64) return dataURLFromBase64(b64, null);
  }
  return source.previewUrl ?? "";
}

/** 存成导入图，并带上 imageB64 / imageBlob，远程内核才拼得进请求。 */
async function importRenderedImage(dataURL: string, name: string): Promise<SourceImage> {
  const imageB64 = stripDataURLPrefix(dataURL);
  if (!imageB64) throw new Error("生成的图片是空的");
  const imported = await ImportImageFromB64(imageB64, name);
  if (!imported?.path) throw new Error("导入生成的图片失败");
  const ref = await RegisterImportedImageAsset(imported.path).catch(() => null);
  const imageBlob = base64ToBlob(imageB64);
  return {
    path: imported.path,
    name,
    size: imageBlob.size,
    // 这两项一定要留着：远程内核不按路径读图，只认这里的数据。
    imageB64,
    imageBlob,
    previewUrl: imported.previewUrl ?? ref?.previewUrl,
    previewWidth: imported.previewWidth ?? ref?.previewWidth,
    previewHeight: imported.previewHeight ?? ref?.previewHeight,
  };
}

/**
 * 画布上有标注时，用原图 + 全部标注在原图分辨率上画一张说明图，存成导入图。
 * 读不到原图、画不出来、存不下都返回 null，调用方退回纯文字提示。
 */
export async function prepareAnnotationGuide(input: {
  annotations: readonly Annotation[];
  dimensions: { w: number; h: number } | null;
  sourceB64: string;
  fallbackURL?: string;
}): Promise<SourceImage | null> {
  try {
    const { annotations, sourceB64, fallbackURL } = input;
    if (!annotations || annotations.length === 0) return null;
    const sourceURL = sourceB64 ? dataURLFromBase64(sourceB64, null) : (fallbackURL ?? "");
    if (!sourceURL) return null;
    const dimensions = input.dimensions ?? (sourceB64 ? await loadImageDims(sourceB64) : null);
    if (!dimensions || !dimensions.w || !dimensions.h) return null;
    const dataURL = await renderAnnotationGuideDataURL({ sourceURL, dimensions, annotations });
    return await importRenderedImage(dataURL, annotationGuideFileName(dimensions));
  } catch {
    return null;
  }
}

export function createEditInputActions(store: StateAdapter) {
  return {
    setSourceRole(index: number, role: SourceRoleId | null) {
      const normalized = normalizeSourceRole(role);
      store.setState((state) => {
        const target = state.sources[index];
        // 第 1 张是要改的原图，不设分工。
        if (!target || index === 0) return {};
        const next = state.sources.map((source, position) => {
          if (position !== index) return source;
          const copy: SourceImage = { ...source };
          if (normalized) copy.role = normalized;
          else delete copy.role;
          return copy;
        });
        return { sources: next };
      });
    },

    /**
     * 把输入框里的图拼成一张参考板，拼好后输入框里只留这一张。原来的图文件不动，
     * 板子是新存的一张导入图。确认框由调用它的界面先弹。
     */
    async buildReferenceBoard(): Promise<boolean> {
      const state = store.getState();
      if (state.referenceBoardBusy) return false;
      const sources = state.sources;
      if (sources.length < REFERENCE_BOARD_MIN_IMAGES) {
        state.pushToast(`拼参考板至少要 ${REFERENCE_BOARD_MIN_IMAGES} 张图`, "warn");
        return false;
      }
      const picked = sources.slice(0, REFERENCE_BOARD_MAX_IMAGES);
      store.setState({ referenceBoardBusy: true });
      try {
        const urls: string[] = [];
        for (const source of picked) {
          const url = await resolveSourceImageDataURL(source);
          if (!url) {
            store.getState().pushToast(`「${source.name}」读不出来，没有拼参考板`, "warn", 6000);
            return false;
          }
          urls.push(url);
        }
        const dataURL = await renderReferenceBoardDataURL(urls);
        const name = referenceBoardName(picked.length);
        const board = await importRenderedImage(dataURL, name);
        store.setState({
          sources: [board],
          mode: "edit",
          editSourceMode: "manual",
          // 板子的尺寸和原来的图没关系，蒙版对不上了。
          maskDataURL: null,
          maskTargetPath: null,
          strokes: [],
          errorMessage: null,
          errorCanRetry: false,
          errorRawPath: null,
        });
        const dropped = sources.length - picked.length;
        store.getState().pushToast(
          dropped > 0
            ? `已拼成参考板（只用了前 ${picked.length} 张，多出的 ${dropped} 张没放进去）`
            : `已拼成参考板，图上标了 A 到 ${referenceBoardLetter(picked.length - 1)}`,
          "success",
          6000,
        );
        return true;
      } catch (error: any) {
        store.getState().pushToast(`拼参考板失败：${error?.message ?? error}`, "error", 6000);
        return false;
      } finally {
        store.setState({ referenceBoardBusy: false });
      }
    },
  };
}
