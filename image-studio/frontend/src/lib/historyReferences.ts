import type { HistoryItem } from "../types/domain";

// 一条记录最多记多少张源图路径，和 compatState 落盘时的上限一致。
export const MAX_HISTORY_REFERENCE_PATHS = 32;

/** 去掉空的和重复的路径，顺序不变。 */
export function cleanReferencePaths(paths: readonly unknown[] | null | undefined): string[] {
  if (!Array.isArray(paths)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of paths) {
    if (typeof raw !== "string") continue;
    const path = raw.trim();
    if (!path || seen.has(path)) continue;
    seen.add(path);
    out.push(path);
    if (out.length >= MAX_HISTORY_REFERENCE_PATHS) break;
  }
  return out;
}

/**
 * 一条图生图记录用过的源图和参考图，按发请求时的顺序，第一张是源图。
 * 新记录存在 sourcePaths 里；之前的版本只记了第一张（parentId）。
 */
export function historyReferencePaths(
  item: Pick<HistoryItem, "mode" | "sourcePaths" | "parentId"> | null | undefined,
): string[] {
  if (!item || item.mode !== "edit") return [];
  const recorded = cleanReferencePaths(item.sourcePaths);
  if (recorded.length > 0) return recorded;
  // parentId 存的一直是第一张源图的路径，不像路径的值不认。
  return item.parentId && /[\\/]/.test(item.parentId) ? cleanReferencePaths([item.parentId]) : [];
}

/** 和输入框里的叫法一致：第一张是源图，后面是参考 1、参考 2…… */
export function referenceLabel(index: number): string {
  return index === 0 ? "源图" : `参考 ${index}`;
}

/** 显示和另存为用的文件名。从对话框收进导入目录的副本带一段内容哈希，这里去掉。 */
export function referenceFileName(path: string): string {
  const base = path.split(/[\\/]/).pop() || path;
  return base.replace(/-[0-9a-f]{12}(\.[A-Za-z0-9]+)$/, "$1");
}
