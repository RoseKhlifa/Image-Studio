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

/**
 * 按记录重新生成时有图用不了的提示。安卓没有应用目录的限制，原因只会是文件没了；
 * 把还在的图放回输入框的按钮只在桌面工作台（Windows、macOS）的详情里有。
 */
export function regenerateUnusableMessage(
  count: number,
  host: { isAndroid: boolean; canPutBack: boolean },
): string {
  const why = host.isAndroid ? "文件被移走或删掉了" : "文件被移走，或者不在应用目录里";
  const hint = host.canPutBack ? "可以在详情里把还在的放回输入框再生成。" : "";
  return `这条记录有 ${count} 张源图或参考图用不了（${why}），没有重新生成。${hint}`;
}

type CanvasDrafts = {
  maskDataURL: string | null;
  maskTargetPath: string | null;
  strokes: readonly { erase?: boolean }[];
  annotations: readonly unknown[];
  sources: readonly { path: string }[];
};

/**
 * 按一条图生图记录重新生成之前，看画布上有没有会把请求带偏的东西，有就返回原因。
 * 蒙版只在它画的正是这条记录的第一张源图时才带上（重抽一次同样的局部重绘）；
 * 标注每次出图后都会清掉，还在的一定是后来画的，跟这条记录无关。
 */
export function regenerateBlockReason(drafts: CanvasDrafts, firstPath: string): string | null {
  const hasMask = !!drafts.maskDataURL || drafts.strokes.some((stroke) => !stroke.erase);
  if (hasMask && (drafts.maskTargetPath || drafts.sources[0]?.path || "") !== firstPath) {
    return "画布上的蒙版是给另一张图画的，按这条记录重新生成用不上它。先清空蒙版再试。";
  }
  if (drafts.annotations.length > 0) {
    return "画布上有标注，按这条记录重新生成用不上它们。先清掉标注再试。";
  }
  return null;
}
