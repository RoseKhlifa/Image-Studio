import { useRef, type DragEvent, type MouseEvent } from "react";
import type { HistoryItem } from "../../types/domain";
import {
  buildHistoryItemDragExport,
  shouldUseNativeFileDrag,
  writeHistoryItemFileDragData,
  type DragExportSpec,
} from "../../lib/dragExport.ts";
import { useNativeFileDrag } from "../common/useNativeFileDrag";
import { beginOutgoingDrag } from "../../lib/outgoingDrag";
import { usePlatform } from "../../platform/context";

export type ImageDragOutProps = {
  draggable: boolean;
  onMouseDown: (event: MouseEvent<HTMLElement>) => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onClickCapture: (event: MouseEvent<HTMLElement>) => void;
};

// 让任意元素（工具栏按钮、结果缩略图）都能把原图拖出去：Windows / macOS 上
// 图片有本地文件时走原生拖拽，其他情况用 HTML5 拖拽带上文件数据。元素自己的
// 点击照常生效；拖完之后 WebView 可能还会补一次 click，这里把它吞掉。
// 没有能拖出的来源（预览帧、空图）时返回 null。
export function useImageDragOut(
  item: HistoryItem | null | undefined,
  sourceURL?: string | null,
): { spec: DragExportSpec; props: ImageDragOutProps } | null {
  const { targetPlatform } = usePlatform();
  const draggingRef = useRef(false);
  const endedAtRef = useRef(0);
  const begin = () => {
    draggingRef.current = true;
  };
  const end = () => {
    draggingRef.current = false;
    endedAtRef.current = Date.now();
  };
  const nativeDrag = useNativeFileDrag(item?.savedPath, { item, onStart: begin, onEnd: end });
  const spec = item ? buildHistoryItemDragExport(item, sourceURL) : null;
  if (!item || !spec) return null;

  return {
    spec,
    props: {
      draggable: !nativeDrag.native,
      onMouseDown: (event) => {
        // 新的一次按下：上一轮如果没收到 dragend，也不再拦后面的点击。
        draggingRef.current = false;
        nativeDrag.onMouseDown(event);
      },
      onDragStart: (event) => {
        event.stopPropagation();
        if (shouldUseNativeFileDrag(targetPlatform, item.savedPath)) {
          event.preventDefault();
          return;
        }
        begin();
        beginOutgoingDrag(item);
        event.dataTransfer.effectAllowed = "copy";
        writeHistoryItemFileDragData(event.dataTransfer, item, spec);
      },
      onDragEnd: end,
      onClickCapture: (event) => {
        if (draggingRef.current || Date.now() - endedAtRef.current < 400) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
    },
  };
}
