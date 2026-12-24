import type { HistoryItem } from "../types/domain";
import { ReadImageAsBase64, SaveImageAs, SaveImagePathAs, SaveImagePathToDir, SaveImageToDir } from "../platform/runtime/host";
import { originalForSave, saveGrid } from "./gallerySave";
import { loadHistoryFullImage } from "./storage";
import { blobToBase64 } from "./images";
import { androidTarget, saveImageForPlatform } from "../platform/android/bridge";
import { suggestedImageName } from "./imageFileNames.ts";

export async function saveHistoryItemAs(item: HistoryItem): Promise<string> {
  return saveOriginalAs(item, suggestedImageName(item));
}

async function saveOriginalAs(item: HistoryItem, suggested: string): Promise<string> {
  if (androidTarget.isAndroid) {
    const source = await originalForSave(item, ReadImageAsBase64, loadHistoryFullImage, blobToBase64);
    if (source.path) return SaveImagePathAs(source.path, suggested);
    return saveImageForPlatform(source.data!, suggested, SaveImageAs);
  }
  if (item.savedPath) return SaveImagePathAs(item.savedPath, suggested);
  if (item.imageB64) return saveImageForPlatform(item.imageB64, suggested, SaveImageAs);
  throw new Error("当前图片没有可保存内容");
}

export const saveGallery = (items: HistoryItem[]) => saveGrid(items, saveHistoryItemAs);

export async function saveHistoryItemToDirectory(item: HistoryItem, directory: string): Promise<string> {
  return saveHistoryItemToDirectoryAs(item, directory, suggestedImageName(item));
}

export async function saveHistoryItemToDirectoryAs(item: HistoryItem, directory: string, suggestedName: string): Promise<string> {
  if (androidTarget.isAndroid) return saveOriginalAs(item, suggestedName);
  if (item.savedPath) return SaveImagePathToDir(item.savedPath, directory, suggestedName);
  if (item.imageB64) return SaveImageToDir(item.imageB64, directory, suggestedName);
  throw new Error("当前图片没有可保存内容");
}

export async function saveHistoryItemsToDirectory(items: HistoryItem[], directory: string): Promise<string[]> {
  const saved: string[] = [];
  for (const item of items) {
    saved.push(await saveHistoryItemToDirectory(item, directory));
  }
  return saved;
}
