import { referenceFileName } from "../lib/historyReferences";
import { base64ToBlob } from "../lib/images";
import { ReadImageAsBase64, RegisterImportedImageAsset } from "../platform/runtime/host";
import type { SourceImage } from "../types/domain";

/**
 * 把一条记录的源图路径换成输入框里的源图，顺序不变。读不了的（文件被移走，或者
 * 旧记录里应用目录外的路径，后端不让读）跳过。路径用记录里存的原样，这样蒙版
 * 目标、去重这些按路径比对的地方都对得上。
 *
 * 安卓和浏览器预览没有预览服务，拿不到 previewUrl；它们出图时也只认图片数据、不按
 * 路径读文件。所以这时把图读进来带上，和从相册选的图一样，输入框也能显示缩略图；
 * 读不到就当这张用不了。
 */
export async function resolveHistoryReferenceSources(paths: readonly string[]): Promise<SourceImage[]> {
  const found = await Promise.all(paths.map(async (path): Promise<SourceImage | null> => {
    const ref = await RegisterImportedImageAsset(path).catch(() => null);
    if (!ref) return null;
    const source: SourceImage = {
      path,
      name: referenceFileName(path),
      size: 0,
      previewUrl: ref.previewUrl,
      previewWidth: ref.previewWidth,
      previewHeight: ref.previewHeight,
    };
    if (ref.previewUrl) return source;
    try {
      const imageB64 = (await ReadImageAsBase64(path))?.trim() ?? "";
      if (!imageB64) return null;
      const imageBlob = base64ToBlob(imageB64);
      return { ...source, size: imageBlob.size, imageB64, imageBlob };
    } catch {
      return null;
    }
  }));
  return found.filter((source): source is SourceImage => source !== null);
}
