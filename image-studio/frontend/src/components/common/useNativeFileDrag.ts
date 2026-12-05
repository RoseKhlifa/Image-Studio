import { useEffect, useRef, type MouseEvent } from "react";
import { shouldUseNativeFileDrag } from "../../lib/dragExport";
import { beginOutgoingDrag, endOutgoingDrag } from "../../lib/outgoingDrag";
import { usePlatform } from "../../platform/context";
import { BeginNativeFileDrag } from "../../platform/runtime/host";
import { trackNativeFileDragGesture } from "../../platform/runtime/nativeFileDragGesture";
import { useStudioStore } from "../../state/studioStore";
import type { HistoryItem } from "../../types/domain";

// Native drag-out of a saved image file (Windows OLE / macOS NSDragging).
//
// Every native drag is registered as the app's own outgoing drag while it runs,
// so the window's drop-to-import does not mistake it for a file dragged in.
// Pass `item` when the dragged file is a history image: dropping it on the
// prompt box then reuses it as the source image.
//
// onStart / onEnd run when a native drag actually begins (after the pointer has
// moved a few pixels) and when it finishes, so a caller can ignore the click
// the WebView may still deliver once the drag is over.
export function useNativeFileDrag(
  savedPath?: string | null,
  handlers?: { item?: HistoryItem | null; onStart?: () => void; onEnd?: () => void },
) {
  const { targetPlatform } = usePlatform();
  const native = shouldUseNativeFileDrag(targetPlatform, savedPath);
  const cleanupRef = useRef<() => void>(() => {});
  const pendingRef = useRef(false);
  useEffect(() => () => cleanupRef.current(), []);

  const onMouseDown = (event: MouseEvent<HTMLElement>) => {
    if (!native || !savedPath || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    cleanupRef.current();
    const item = handlers?.item ?? null;
    cleanupRef.current = trackNativeFileDragGesture(window, event, () => {
      pendingRef.current = true;
      beginOutgoingDrag(item);
      handlers?.onStart?.();
      void BeginNativeFileDrag(savedPath).catch((error: unknown) => {
        useStudioStore.getState().pushToast(
          `拖出复制失败:${error instanceof Error ? error.message : String(error)}`,
          "error",
          6000,
        );
      }).finally(() => {
        pendingRef.current = false;
        endOutgoingDrag();
        handlers?.onEnd?.();
      });
    });
  };
  return { native, onMouseDown };
}
