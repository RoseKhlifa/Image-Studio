import { createElement } from "react";
import {
  Columns2, Copy, FileJson, FolderOpen, ImagePlus, Info, Link, RefreshCw, SlidersHorizontal, Star, StarOff, Trash2,
} from "lucide-react";
import type { HistoryItem } from "../../types/domain";
import type { MenuItem } from "../common/ContextMenu";

// Every lucide icon shares one component type.
type MenuIconComponent = typeof Info;

function icon(component: MenuIconComponent) {
  return createElement(component, { className: "h-3.5 w-3.5" });
}

type SharedHistoryMenuActions = {
  currentImageId?: string | null;
  onOpenDetail: () => void;
  onCopyPrompt: () => void;
  onCopySavedPath: () => void;
  // Desktop only; the label follows the platform (在文件夹中显示 / 在访达中显示).
  onRevealFile?: () => void;
  revealLabel?: string;
  onOpenRaw: () => void;
  onApplyParams: () => void;
  onRegenerate: () => void;
  onReuseAsSource: () => void;
  onToggleCompare: () => void;
  onToggleStar?: () => void;
  onDelete: () => void;
  isCompare?: boolean;
};

export function buildSharedHistoryMenu(
  item: HistoryItem,
  actions: SharedHistoryMenuActions,
): MenuItem[] {
  return [
    { label: "详情", icon: icon(Info), onClick: actions.onOpenDetail },
    ...(actions.onToggleStar ? [{
      label: item.starred ? "取消星标" : "加星标",
      icon: icon(item.starred ? StarOff : Star),
      onClick: actions.onToggleStar,
    }] : []),
    {
      label: "复制提示词",
      icon: icon(Copy),
      separatorBefore: true,
      onClick: actions.onCopyPrompt,
    },
    {
      label: "复制本地路径",
      icon: icon(Link),
      disabled: !item.savedPath,
      onClick: actions.onCopySavedPath,
    },
    ...(actions.onRevealFile ? [{
      label: actions.revealLabel ?? "在文件夹中显示",
      icon: icon(FolderOpen),
      disabled: !item.savedPath,
      onClick: actions.onRevealFile,
    }] : []),
    {
      label: "查看原始响应",
      icon: icon(FileJson),
      disabled: !item.rawPath,
      onClick: actions.onOpenRaw,
    },
    {
      separatorBefore: true,
      label: "只应用参数",
      icon: icon(SlidersHorizontal),
      onClick: actions.onApplyParams,
    },
    {
      label: "用这组参数重新生成",
      icon: icon(RefreshCw),
      onClick: actions.onRegenerate,
    },
    {
      separatorBefore: true,
      label: "设为源图",
      icon: icon(ImagePlus),
      disabled: !(item.savedPath || item.imageB64 || item.fullUrl || item.imageId),
      onClick: actions.onReuseAsSource,
    },
    {
      label: actions.isCompare ? "取消对比" : "用作对比图 (B)",
      icon: icon(Columns2),
      disabled: actions.currentImageId === item.id,
      onClick: actions.onToggleCompare,
    },
    {
      label: "删除",
      icon: icon(Trash2),
      danger: true,
      separatorBefore: true,
      onClick: actions.onDelete,
    },
  ];
}
