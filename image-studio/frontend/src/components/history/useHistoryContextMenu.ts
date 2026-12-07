import { useState } from "react";
import { usePlatform } from "../../platform/context";
import { canRevealFile, RevealFile } from "../../platform/runtime/host";
import type { HistoryItem, Toast } from "../../types/domain";
import type { MenuItem } from "../common/ContextMenu";
import { buildSharedHistoryMenu } from "./historyMenus";

type HistoryContextMenuArgs = {
  compareItemId?: string | null;
  currentImageId?: string | null;
  onApplyParams: (item: HistoryItem) => void;
  onDelete: (item: HistoryItem) => void;
  onOpenDetail: (item: HistoryItem) => void;
  onRegenerate: (item: HistoryItem) => void;
  onReuseAsSource: (item: HistoryItem) => void;
  onToggleCompare: (item: HistoryItem) => void;
  onToggleStar?: (item: HistoryItem) => void;
  pushToast: (message: string, kind?: Toast["kind"]) => void;
};

type HistoryMenuState = {
  item: HistoryItem;
  x: number;
  y: number;
};

export function useHistoryContextMenu({
  compareItemId,
  currentImageId,
  onApplyParams,
  onDelete,
  onOpenDetail,
  onRegenerate,
  onReuseAsSource,
  onToggleCompare,
  onToggleStar,
  pushToast,
}: HistoryContextMenuArgs) {
  const [menu, setMenu] = useState<HistoryMenuState | null>(null);
  const [rawPath, setRawPath] = useState<string | null>(null);
  const { isMac, isWindows } = usePlatform();
  // Windows selects the file in Explorer and macOS in Finder; Linux opens the folder.
  const revealLabel = isMac ? "在访达中显示" : isWindows ? "在文件夹中显示" : "打开所在文件夹";

  function buildMenu(item: HistoryItem): MenuItem[] {
    return buildSharedHistoryMenu(item, {
      currentImageId: currentImageId ?? null,
      isCompare: compareItemId === item.id,
      onOpenDetail: () => onOpenDetail(item),
      onCopyPrompt: () => navigator.clipboard.writeText(item.prompt ?? "").then(
        () => pushToast("已复制提示词", "success"),
        () => pushToast("复制失败", "error"),
      ),
      onCopySavedPath: () => navigator.clipboard.writeText(item.savedPath ?? "").then(
        () => pushToast("已复制路径", "success"),
        () => pushToast("复制失败", "error"),
      ),
      onRevealFile: canRevealFile()
        ? () => {
          if (!item.savedPath) return;
          RevealFile(item.savedPath).catch((error) => pushToast(error?.message ?? "无法打开所在文件夹", "warn"));
        }
        : undefined,
      revealLabel,
      onOpenRaw: () => setRawPath(item.rawPath ?? null),
      onApplyParams: () => onApplyParams(item),
      onRegenerate: () => onRegenerate(item),
      onReuseAsSource: () => onReuseAsSource(item),
      onToggleCompare: () => onToggleCompare(item),
      onToggleStar: onToggleStar ? () => onToggleStar(item) : undefined,
      onDelete: () => onDelete(item),
    });
  }

  return {
    buildMenu,
    closeMenu: () => setMenu(null),
    closeRaw: () => setRawPath(null),
    menu,
    openMenu: (item: HistoryItem, x: number, y: number) => setMenu({ item, x, y }),
    rawPath,
  };
}
