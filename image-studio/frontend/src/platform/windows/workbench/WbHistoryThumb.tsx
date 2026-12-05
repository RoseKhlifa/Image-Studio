import type React from "react";
import { Ellipsis, Image as ImageIcon } from "lucide-react";
import { useNativeFileDrag } from "../../../components/common/useNativeFileDrag";
import {
  buildHistoryItemDragExport,
  shouldUseNativeFileDrag,
  writeHistoryItemFileDragData,
} from "../../../lib/dragExport";
import { historyPreviewSrc, useBlobURL, useImageLoadState } from "../../../lib/images";
import { usePlatform } from "../../../platform/context";
import type { HistoryItem } from "../../../types/domain";
import { cx } from "./wbPrimitives";
import "./wb-history-dialogs.css";

// 同提示词弹窗的缩略图网格，和完整历史里展开的那一组共用这一个方块：
// 单击查看，Shift+单击加入对比，双击设为源图，右键或右下角的按钮开菜单，
// 还能直接把图片拖到别的软件里（Windows 走原生拖出）。
export function WbHistoryThumb({
  index,
  isCompare,
  isCurrent,
  item,
  onOpenMenu,
  onReuse,
  onSelect,
  onToggleCompare,
}: {
  // 没有 batchIndex 的老记录用列表下标当序号。
  index: number;
  isCompare: boolean;
  isCurrent: boolean;
  item: HistoryItem;
  onOpenMenu: (item: HistoryItem, x: number, y: number) => void;
  onReuse: (item: HistoryItem) => void;
  onSelect: (item: HistoryItem) => void;
  onToggleCompare: (item: HistoryItem | null) => void;
}) {
  const { targetPlatform } = usePlatform();
  const previewURL = useBlobURL(item.previewBlob ?? item.imageBlob ?? null, item.imageB64 ?? null);
  const imageSrc = historyPreviewSrc(item, previewURL);
  const loadState = useImageLoadState(imageSrc || null);
  const nativeDrag = useNativeFileDrag(item.savedPath, { item });
  const dragSpec = buildHistoryItemDragExport(item);
  // 组里按位置编号。批量序号（batchIndex）在这里没用：分几次生成的同提示词
  // 图片各自都是第 1 张，会显示成一排 #1。
  const displayIndex = index + 1;

  function openMenu(event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    onOpenMenu(item, event.clientX, event.clientY);
  }

  function handleClick(event: React.MouseEvent<HTMLButtonElement>) {
    if (event.button === 2 || event.ctrlKey) return;
    if (event.shiftKey) {
      onToggleCompare(isCompare ? null : item);
      return;
    }
    onSelect(item);
  }

  function handleMouseDown(event: React.MouseEvent<HTMLButtonElement>) {
    if (event.button === 2 || event.ctrlKey) {
      openMenu(event);
      return;
    }
    nativeDrag.onMouseDown(event);
  }

  function handleDragStart(event: React.DragEvent<HTMLButtonElement>) {
    if (!dragSpec) {
      event.preventDefault();
      return;
    }
    event.stopPropagation();
    if (shouldUseNativeFileDrag(targetPlatform, item.savedPath)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "copy";
    writeHistoryItemFileDragData(event.dataTransfer, item, dragSpec);
  }

  return (
    <div className="wb-hd-cell">
      <button
        type="button"
        className={cx("wb-hd-thumb", isCompare && "is-compare")}
        aria-current={isCurrent ? "true" : undefined}
        aria-label={`第 ${displayIndex} 张:${item.prompt || "(无 prompt)"}`}
        draggable={!!dragSpec && !nativeDrag.native}
        onClick={handleClick}
        onMouseDown={handleMouseDown}
        onDoubleClick={() => onReuse(item)}
        onContextMenu={openMenu}
        onDragStart={handleDragStart}
      >
        {loadState === "ready" ? (
          <img src={imageSrc} alt="" loading="lazy" decoding="async" draggable={false} />
        ) : (
          <span className="wb-hd-ph" aria-hidden="true" />
        )}
      </button>
      {item.mode === "edit" ? (
        <span className="wb-hd-badge is-mode">
          <ImageIcon />
          图生图
        </span>
      ) : null}
      <span className="wb-hd-idx">#{displayIndex}</span>
      {isCompare ? <span className="wb-hd-badge is-cmp">对比 B</span> : null}
      <button
        type="button"
        className="wb-hd-menu"
        aria-label="更多"
        data-tip="更多"
        onClick={openMenu}
        onContextMenu={openMenu}
      >
        <Ellipsis className="wb-xs" />
      </button>
    </div>
  );
}
