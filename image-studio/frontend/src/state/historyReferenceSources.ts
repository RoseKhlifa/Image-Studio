import { referenceFileName } from "../lib/historyReferences";
import { RegisterImportedImageAsset } from "../platform/runtime/host";
import type { SourceImage } from "../types/domain";

/**
 * 把一条记录的源图路径换成输入框里的源图，顺序不变。读不了的（文件被移走，或者
 * 旧记录里应用目录外的路径，后端不让读）跳过。路径用记录里存的原样，这样蒙版
 * 目标、去重这些按路径比对的地方都对得上。
 */
export async function resolveHistoryReferenceSources(paths: readonly string[]): Promise<SourceImage[]> {
  const found = await Promise.all(paths.map(async (path): Promise<SourceImage | null> => {
    const ref = await RegisterImportedImageAsset(path).catch(() => null);
    if (!ref) return null;
    return {
      path,
      name: referenceFileName(path),
      size: 0,
      previewUrl: ref.previewUrl,
      previewWidth: ref.previewWidth,
      previewHeight: ref.previewHeight,
    };
  }));
  return found.filter((source): source is SourceImage => source !== null);
}
