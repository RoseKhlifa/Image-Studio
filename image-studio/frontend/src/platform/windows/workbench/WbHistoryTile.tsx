import { memo } from "react";
import type React from "react";
import { BookmarkPlus, Check, Image as ImageIcon, Layers, Star } from "lucide-react";
import {
  buildHistoryItemDragExport,
  shouldUseNativeFileDrag,
  writeHistoryItemFileDragData,
} from "../../../lib/dragExport";
import { historyPreviewSrc, useBlobURL, useImageLoadState } from "../../../lib/images";
import { useNativeFileDrag } from "../../../components/common/useNativeFileDrag";
import { qualityLabel, sizeLabel } from "../../../components/history/historyLabels";
import type { HistoryPromptEntry, HistoryPromptGroup } from "../../../components/history/historyPromptGroups";
import { usePlatform } from "../../../platform/context";
import { useStudioStore } from "../../../state/studioStore";
import type { HistoryItem } from "../../../types/domain";
import { cx } from "./wbPrimitives";
import "./wb-workflow.css";
import "./wb-history-star.css";

// Footer line of the hover card: mode, size, quality, when, group size.
function tileMeta(item: HistoryItem, groupSize: number): string {
  const parts = [item.mode === "edit" ? "图生图" : "文生图", sizeLabel(item.size), qualityLabel(item.quality), whenLabel(item.createdAt)];
  if (groupSize > 1) parts.push(`同提示词 ${groupSize} 张`);
  return parts.join(" · ");
}

// The pane's day headers include ranges such as 本周早些时候, so anything
// older than today carries its date.
function whenLabel(createdAt: number): string {
  const date = new Date(createdAt);
  const now = new Date();
  const clock = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (date.toDateString() === now.toDateString()) return clock;
  const day = `${date.getMonth() + 1}月${date.getDate()}日`;
  return date.getFullYear() === now.getFullYear() ? `${day} ${clock}` : `${date.getFullYear()}年${day} ${clock}`;
}

// One square thumbnail in the history grid. Memoized because the pane can hold
// hundreds of tiles: every callback it takes has a stable identity.
export const WbHistoryTile = memo(function WbHistoryTile({
  entry,
  isCompare,
  isCurrent,
  onOpenGroup,
  onOpenMenu,
  onReuse,
  onSelect,
  onToggleCompare,
  onToggleStar,
  selecting,
  picked,
  onTogglePicked,
}: {
  entry: HistoryPromptEntry;
  isCompare: boolean;
  isCurrent: boolean;
  onOpenGroup: (group: HistoryPromptGroup) => void;
  onOpenMenu: (item: HistoryItem, x: number, y: number) => void;
  onReuse: (item: HistoryItem) => void;
  onSelect: (item: HistoryItem) => void;
  onToggleCompare: (item: HistoryItem | null) => void;
  onToggleStar: (item: HistoryItem) => void;
  // 选择模式：缩略图上出现勾选框，点整张卡就是勾选 / 取消。叠成一摞的卡
  // （同提示词 N 张）代表组里每一张，传的是整组的 id。
  selecting?: boolean;
  picked?: boolean;
  onTogglePicked?: (ids: readonly string[]) => void;
}) {
  const { targetPlatform } = usePlatform();
  // 动作的引用是稳定的，订阅它不会让这些缩略图多渲染。
  const saveImageToReferences = useStudioStore((state) => state.saveImageToReferences);
  // A group tile stands for its newest item: that is what gets selected,
  // dragged and previewed; the badge opens the whole group.
  const item = entry.kind === "group" ? entry.group.representative : entry.item;
  const groupSize = entry.kind === "group" ? entry.group.items.length : 1;
  const nativeDrag = useNativeFileDrag(item.savedPath, { item });
  const previewURL = useBlobURL(item.previewBlob ?? item.imageBlob ?? null, item.imageB64 ?? null);
  const imageSrc = historyPreviewSrc(item, previewURL);
  const imageLoadState = useImageLoadState(imageSrc || null);
  const dragSpec = buildHistoryItemDragExport(item);
  const label = item.prompt || "(无 prompt)";

  function openMenuFromEvent(event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    onOpenMenu(item, event.clientX, event.clientY);
  }

  function handleSelect(event: React.MouseEvent) {
    if (event.button === 2 || event.ctrlKey) return;
    // 选择模式下点整张卡就是勾选 / 取消，不换画布上的图。一摞就整组一起勾，
    // 删的时候整摞都删，不会只删掉最上面那张。
    if (selecting) {
      onTogglePicked?.(entry.kind === "group" ? entry.group.items.map((member) => member.id) : [item.id]);
      return;
    }
    if (event.shiftKey) {
      onToggleCompare(isCompare ? null : item);
      return;
    }
    onSelect(item);
  }

  function handleMouseDown(event: React.MouseEvent) {
    if (event.button === 2 || event.ctrlKey) {
      openMenuFromEvent(event);
    }
  }

  function handleImageDragStart(event: React.DragEvent<HTMLElement>) {
    if (!dragSpec) return;
    event.stopPropagation();
    if (shouldUseNativeFileDrag(targetPlatform, item.savedPath)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "copy";
    writeHistoryItemFileDragData(event.dataTransfer, item, dragSpec);
  }

  function openGroup(event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (entry.kind === "group") onOpenGroup(entry.group);
  }

  function saveToReferences(event: React.MouseEvent | React.KeyboardEvent) {
    event.preventDefault();
    event.stopPropagation();
    saveImageToReferences(item);
  }

  function toggleStar(event: React.MouseEvent | React.KeyboardEvent) {
    event.preventDefault();
    event.stopPropagation();
    onToggleStar(item);
  }

  return (
    <button
      type="button"
      className={cx("wb-tile", isCompare && "is-compare", selecting && picked && "is-picked")}
      aria-current={isCurrent ? "true" : undefined}
      aria-label={label}
      aria-pressed={selecting ? !!picked : undefined}
      // The tile only has room for two lines of the prompt; hovering it (or
      // focusing it from the keyboard) opens the whole prompt beside the pane.
      data-tip={label}
      data-tip-long=""
      data-tip-sub={tileMeta(item, groupSize)}
      data-tip-place="left"
      onClick={handleSelect}
      onMouseDown={handleMouseDown}
      onDoubleClick={() => { if (!selecting) onReuse(item); }}
      onContextMenu={openMenuFromEvent}
    >
      <span
        className="wb-tile-img"
        draggable={!selecting && !!dragSpec && !nativeDrag.native}
        onMouseDown={selecting ? undefined : nativeDrag.onMouseDown}
        onDragStart={handleImageDragStart}
      >
        {imageLoadState === "ready" ? (
          <img src={imageSrc} alt="" loading="lazy" decoding="async" draggable={false} />
        ) : (
          <span className="wb-tile-ph" aria-hidden="true" />
        )}
      </span>
      {selecting ? (
        <span className={cx("wb-tile-pick", picked && "is-on")} aria-hidden="true">
          <Check />
        </span>
      ) : (
        <>
          {/* 这张卡本身是 button，里面的入口沿用下面计数角标那样的 span。 */}
          <span
            className="wb-tile-star"
            role="button"
            tabIndex={0}
            aria-label="加入常用参考图"
            data-tip="加入常用参考图"
            onClick={saveToReferences}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              saveToReferences(event);
            }}
          >
            <BookmarkPlus />
          </span>
          <span
            className={cx("wb-tile-fav", item.starred && "is-on")}
            role="button"
            tabIndex={0}
            aria-label={item.starred ? "取消星标" : "加星标"}
            aria-pressed={item.starred ? "true" : "false"}
            data-tip={item.starred ? "取消星标" : "加星标"}
            onClick={toggleStar}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              toggleStar(event);
            }}
          >
            <Star />
          </span>
        </>
      )}
      {item.mode === "edit" ? (
        <span className="wb-badge wb-b-mode">
          <ImageIcon />
          图生图
        </span>
      ) : null}
      {entry.kind === "group" ? (
        <span
          className="wb-badge wb-b-count"
          data-tip={`同提示词 ${groupSize} 张|点开看全部`}
          onClick={openGroup}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Layers />
          <span className="wb-num">{groupSize}</span>
        </span>
      ) : null}
      <span className="wb-tile-ov" aria-hidden="true"><span className="wb-tile-ov-t">{label}</span></span>
    </button>
  );
});
