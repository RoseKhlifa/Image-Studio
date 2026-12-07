// 修改链：顺着一条记录的源图往上找，看这张图是从哪一轮改过来的。
//
// 一条图生图记录的第一张源图（sourcePaths[0]，旧记录只有 parentId）就是上一轮的
// 出图文件，所以「哪条记录的 savedPath 等于它」就是上一轮。一层层往上找，最多 10 层。
// 不是图生图的记录没有修改链。

import type { HistoryItem } from "../types/domain";

// 最多往上找这么多层，环形引用和超长的链都到此为止。
export const MAX_EDIT_CHAIN_DEPTH = 10;

export type EditChain = {
  // 从最早的一轮排到当前这条，当前这条总在最后。
  items: HistoryItem[];
  // 链还没到头就断了：再往上的记录没有加载、存储里也查不到。
  truncated: boolean;
};

/** 这条记录的第一张源图路径；不是图生图、或者没记源图时返回空串。 */
export function firstSourcePath(item: HistoryItem | null | undefined): string {
  if (!item || item.mode !== "edit") return "";
  const fromList = item.sourcePaths?.find((path) => typeof path === "string" && !!path.trim());
  if (fromList) return fromList.trim();
  // 旧记录只记了 parentId；它要像个文件路径才算（早期版本往里放过记录 id）。
  const parent = typeof item.parentId === "string" ? item.parentId.trim() : "";
  return looksLikePath(parent) ? parent : "";
}

function looksLikePath(value: string): boolean {
  if (!value) return false;
  return value.includes("/") || value.includes("\\");
}

/** 两个路径指的是不是同一个文件。Windows 不分大小写，统一按小写比。 */
export function samePath(a: string | undefined, b: string | undefined): boolean {
  const left = a?.trim();
  const right = b?.trim();
  if (!left || !right) return false;
  return left.toLowerCase().replace(/\\/g, "/") === right.toLowerCase().replace(/\\/g, "/");
}

/**
 * 顺着源图往上拼出修改链。
 *
 * lookup 按出图文件找记录：先在已加载的历史里找，找不到再查存储；查不到返回 null，
 * 这时链就断在这里（truncated 为 true）。
 */
export async function buildEditChain(
  item: HistoryItem,
  lookup: (savedPath: string) => Promise<HistoryItem | null>,
): Promise<EditChain> {
  if (!item || item.mode !== "edit") return { items: [], truncated: false };
  // 当前这条在最后，所以先往前收集，最后再反过来。
  const reversed: HistoryItem[] = [item];
  const seenIDs = new Set<string>([item.id]);
  let cursor = item;
  let truncated = false;

  // 整条链最多 MAX_EDIT_CHAIN_DEPTH 层（含当前这条）。
  while (reversed.length < MAX_EDIT_CHAIN_DEPTH) {
    const sourcePath = firstSourcePath(cursor);
    if (!sourcePath) break;
    const parent = await lookup(sourcePath);
    if (!parent) {
      truncated = true;
      break;
    }
    // 同一条记录又出现了（数据有环，或者两轮指到同一个文件）：到此为止。
    if (seenIDs.has(parent.id)) break;
    seenIDs.add(parent.id);
    reversed.push(parent);
    cursor = parent;
    // 上一轮是文生图，就是链的源头了。
    if (parent.mode !== "edit") break;
  }

  // 层数用完了，但上面还有：也算断了。
  if (!truncated && reversed.length >= MAX_EDIT_CHAIN_DEPTH && firstSourcePath(cursor)) {
    truncated = true;
  }
  return { items: reversed.reverse(), truncated };
}

/**
 * 在已加载的历史里按出图文件找记录，找不到返回 null。
 * 调用方据此先查内存，再去问存储。
 */
export function findLoadedBySavedPath(history: HistoryItem[], savedPath: string): HistoryItem | null {
  for (const entry of history) {
    if (samePath(entry.savedPath, savedPath)) return entry;
  }
  return null;
}
