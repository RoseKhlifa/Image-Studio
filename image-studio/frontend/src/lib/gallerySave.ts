import type { HistoryItem } from "../types/domain";

export async function originalForSave(item: HistoryItem, read: (path: string) => Promise<string>,
  load: (id: string) => Promise<string>, encode: (blob: Blob) => Promise<string>) {
  if (item.savedPath && !item.savedPath.startsWith("memory://")) return { path: item.savedPath };
  let data = item.previewOnly ? "" : item.imageB64;
  if (!data && !item.previewOnly && item.imageBlob) data = await encode(item.imageBlob);
  if (!data && item.savedPath) {
    try { data = await read(item.savedPath); } catch { /* The memory cache may have been evicted. */ }
  }
  if (!data) data = await load(item.id);
  if (!data) throw new Error("找不到原图，请重新加载");
  return { data };
}

export async function saveGrid(items: HistoryItem[], save: (item: HistoryItem) => Promise<string>) {
  let count = 0;
  let reason = "";
  for (const item of items) {
    try {
      if (!await save(item)) throw new Error("未能保存图片");
      count++;
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
      if (reason.includes("存储权限")) break;
    }
  }
  if (count !== items.length) throw new Error(items.length === 1 ? reason : `已保存 ${count}/${items.length} 张，${reason}`);
  return count;
}
