import { useEffect, useState } from "react";
import type { HistoryItem } from "../../types/domain";
import { INTERNAL_HISTORY_ITEM_MIME, readInternalHistoryItemDragData } from "../../lib/dragExport.ts";
import { currentOutgoingDrag, trackPageDrags } from "../../lib/outgoingDrag";

// 拖到带这个属性的元素（输入框）上松开，就把应用里拖出的图片设为源图；
// 经过时元素上会加 data-drop-active，由各界面自己画高亮。
const REUSE_TARGET = "[data-drop-reuse]";
const REUSE_ACTIVE = "data-drop-active";

function hasTransferType(types: readonly string[] | DOMStringList | undefined, expected: string): boolean {
  if (!types) return false;
  return Array.from(types).includes(expected);
}

function isImageDrag(types: readonly string[] | DOMStringList | undefined): boolean {
  return hasTransferType(types, "Files") || hasTransferType(types, INTERNAL_HISTORY_ITEM_MIME);
}

function reuseTargetOf(event: DragEvent): HTMLElement | null {
  const target = event.target as Element | null;
  return (target?.closest?.(REUSE_TARGET) as HTMLElement | null) ?? null;
}

export function useGlobalImageImport(
  importImageFile: (file: File) => Promise<void>,
  importHistoryItem: (item: HistoryItem) => Promise<void>,
) {
  const [dragHover, setDragHover] = useState(false);

  useEffect(() => {
    let depth = 0;
    let highlighted: HTMLElement | null = null;
    let leaveTimer = 0;

    const highlight = (element: HTMLElement | null) => {
      if (highlighted === element) return;
      highlighted?.removeAttribute(REUSE_ACTIVE);
      highlighted = element;
      highlighted?.setAttribute(REUSE_ACTIVE, "");
    };

    // 应用自己拖出的图片还在窗口里（从画布的复制按钮、结果网格、历史缩略图
    // 拖出）：不显示导入遮罩，只有输入框能接住，其他地方显示禁止、松手无效。
    // 不知道拖的是哪张图时输入框也不接。页面里已经有元素接住的拖放
    // （defaultPrevented）不插手。
    const onOwnDragOver = (event: DragEvent, own: { item: HistoryItem | null }) => {
      window.clearTimeout(leaveTimer);
      if (event.defaultPrevented) return;
      event.preventDefault();
      const known = !!own.item || hasTransferType(event.dataTransfer?.types, INTERNAL_HISTORY_ITEM_MIME);
      const target = known ? reuseTargetOf(event) : null;
      highlight(target);
      if (event.dataTransfer) event.dataTransfer.dropEffect = target ? "copy" : "none";
    };

    const onDragEnter = (event: DragEvent) => {
      const types = event.dataTransfer?.types;
      const own = currentOutgoingDrag();
      if (own && isImageDrag(types)) {
        onOwnDragOver(event, own);
        return;
      }
      if (hasTransferType(types, INTERNAL_HISTORY_ITEM_MIME)) {
        event.preventDefault();
        return;
      }
      if (!hasTransferType(types, "Files")) return;
      event.preventDefault();
      depth += 1;
      setDragHover(true);
    };

    const onDragOver = (event: DragEvent) => {
      const types = event.dataTransfer?.types;
      const own = currentOutgoingDrag();
      if (own && isImageDrag(types)) {
        onOwnDragOver(event, own);
        return;
      }
      if (hasTransferType(types, INTERNAL_HISTORY_ITEM_MIME)) {
        event.preventDefault();
        return;
      }
      if (!hasTransferType(types, "Files")) return;
      event.preventDefault();
    };

    const onDragLeave = (event: DragEvent) => {
      const types = event.dataTransfer?.types;
      if (currentOutgoingDrag() && isImageDrag(types)) {
        // 拖拽的 dragleave 拿不到要去的元素。在元素之间移动时紧接着会有下一次
        // dragover；一小会儿没有，说明已经离开窗口（或取消了），去掉高亮。
        window.clearTimeout(leaveTimer);
        leaveTimer = window.setTimeout(() => highlight(null), 120);
        return;
      }
      if (!hasTransferType(types, "Files") && !hasTransferType(types, INTERNAL_HISTORY_ITEM_MIME)) return;
      event.preventDefault();
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragHover(false);
    };

    const onDrop = (event: DragEvent) => {
      const own = currentOutgoingDrag();
      if (own && isImageDrag(event.dataTransfer?.types)) {
        window.clearTimeout(leaveTimer);
        highlight(null);
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (!reuseTargetOf(event)) return;
        const item = readInternalHistoryItemDragData(event.dataTransfer) ?? own.item;
        if (item) void importHistoryItem(item);
        return;
      }

      const handled = event.defaultPrevented;
      event.preventDefault();
      depth = 0;
      setDragHover(false);

      if (handled) return;
      const internalItem = readInternalHistoryItemDragData(event.dataTransfer);
      if (internalItem) {
        void importHistoryItem(internalItem);
        return;
      }

      const files = event.dataTransfer?.files;
      if (!files?.length) return;

      void (async () => {
        for (const file of Array.from(files)) {
          await importImageFile(file);
        }
      })();
    };

    const onDragEnd = () => {
      window.clearTimeout(leaveTimer);
      highlight(null);
    };

    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;

      const items = event.clipboardData?.items;
      if (!items) return;

      for (const item of items) {
        if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
        const file = item.getAsFile();
        if (!file) continue;
        event.preventDefault();
        void importImageFile(file);
        return;
      }
    };

    const stopTrackingPageDrags = trackPageDrags(window);
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", onDragEnd);
    document.addEventListener("paste", onPaste);

    return () => {
      stopTrackingPageDrags();
      window.clearTimeout(leaveTimer);
      highlight(null);
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", onDragEnd);
      document.removeEventListener("paste", onPaste);
    };
  }, [importHistoryItem, importImageFile]);

  return { dragHover };
}
