import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Stage, Layer, Image as KonvaImage, Line, Rect, Arrow } from "react-konva";
import Konva from "konva";
import { useStudioStore } from "../../state/studioStore";
import { useStudioFields } from "../../state/useStudioFields";
import { HistoryItem } from "../../types/domain";
import { usePlatform } from "../../platform/context";
import { ContextMenu, MenuItem } from "../common/ContextMenu";
import { isModalDialogOpen } from "../common/modalState";
import { BatchResultGrid, type BatchResultGridProps } from "./BatchResultGrid";
import { deriveRunGrid, runGridTitle } from "../../state/runGridSlots";
import { CompareOverlay } from "./CompareOverlay";
import type { Stroke } from "../../state/studioStore.types";
import { EmptyState } from "./EmptyState";
import { copyImageB64ToClipboard, copyImageURLToClipboard, useImageFromSource } from "./canvasImage";
import { AnnotationShape } from "./AnnotationShape";
import { useCanvasShortcuts } from "./useCanvasShortcuts";
import { StreamPreviewBadge } from "./StreamPreviewBadge";
import { streamPreviewItemsFromPreviews } from "../../state/studioStore.streamPreview";
import { historyFullSrc, isGIFImage, orderedNavigationItemsForCurrent, sortHistoryItemsByCreatedAtAsc } from "../../lib/images";
import { DragExportHandle } from "./DragExportHandle";
import { MaskOverlayLayer } from "./MaskOverlayLayer";
import { OutpaintFrameLayer } from "./OutpaintFrameLayer";
import {
  OUTPAINT_HANDLE_CURSORS,
  outpaintFrameRect,
  outpaintHandleAtPoint,
  resizeOutpaintInsets,
  type OutpaintHandle,
  type OutpaintInsets,
} from "../../lib/outpaint";
import { AnimatedCanvasImage } from "./AnimatedCanvasImage";
import { macWheelZoomFactor, wheelZoomFactor, zoomCanvasViewAt } from "./canvasZoom";
import { useMacPinchZoom } from "./useMacPinchZoom";

// 画框把手的抓取半径(屏幕像素),命中测试时按当前缩放换算。
const OUTPAINT_GRAB_PX = 10;

// 画布的三个可替换件:空状态、运行 / 结果网格、流式预览角标。不传就用各平台
// 现有的那一套(macOS / Linux / 安卓),Windows 工作台传自己的版本。
function CanvasStageContent({
  emptyState,
  resultGrid: ResultGrid = BatchResultGrid,
  streamBadge,
  dragHandle = true,
}: {
  emptyState?: React.ReactNode;
  resultGrid?: React.ComponentType<BatchResultGridProps>;
  streamBadge?: React.ReactNode;
  // 画布右下角的「拖出复制」手柄。工作台关掉它，改由工具栏的复制按钮拖出。
  dragHandle?: boolean;
}) {
  const {
    currentImage, tool, brushSize, brushMode,
    annotationKind, annotationColor,
    selectedAnnotationId,
    annotations, addAnnotation, removeAnnotation, clearAnnotations,
    maskDataURL,
    maskVisible, maskOpacity, activateMaskTool,
    strokes, pushStroke,
    undoStack, redoStack, undo, redo,
    compareB, compareSplit, setCompareSplit, setCompareB,
    isRunning, cancel, errorMessage, setField,
    streamPreview,
    streamPreviews,
    runningJobs,
    jobsTotal,
    fullscreen,
    toggleFullscreen,
    history,
    batchResults, resultGridOpen, selectBatchResult, closeResultGrid,
    canvasViewResetTick,
    stepBatchResult,
    runSlots,
    activeWorkspaceId, mode, prompt, size, quality, outputFormat,
    outpaintDraft,
  } = useStudioFields([
    "currentImage", "tool", "brushSize", "brushMode",
    "annotationKind", "annotationColor", "selectedAnnotationId", "annotations",
    "addAnnotation", "removeAnnotation", "clearAnnotations", "maskDataURL",
    "maskVisible", "maskOpacity", "activateMaskTool", "strokes",
    "pushStroke", "undoStack", "redoStack", "undo",
    "redo", "compareB", "compareSplit", "setCompareSplit",
    "setCompareB", "isRunning", "cancel", "errorMessage",
    "setField", "streamPreview", "streamPreviews", "runningJobs",
    "jobsTotal", "fullscreen", "toggleFullscreen",
    "history", "batchResults", "resultGridOpen", "selectBatchResult",
    "closeResultGrid", "canvasViewResetTick", "stepBatchResult", "runSlots",
    "activeWorkspaceId", "mode", "prompt", "size", "quality", "outputFormat",
    "outpaintDraft",
  ]);
  const { isMac } = usePlatform();
  const streamPreviewItems = streamPreviewItemsFromPreviews(streamPreviews, {
    workspaceId: activeWorkspaceId,
    mode, prompt, size, quality, outputFormat,
    currentImage,
  });
  const orderedBatchResults = useMemo(() => sortHistoryItemsByCreatedAtAsc(batchResults), [batchResults]);
  const navigationItems = useMemo(
    () => orderedNavigationItemsForCurrent(currentImage?.id, history, batchResults),
    [currentImage?.id, history, batchResults],
  );
  // 运行中 / 本批结果的格子都由 deriveRunGrid 算:格子数在运行开始时定下来,
  // 中途有任务结束也不缩小,失败的那一路留在自己的格子里。
  const runGrid = deriveRunGrid({
    isRunning,
    runningJobs,
    jobsTotal,
    runSlotCount: runSlots[activeWorkspaceId]?.count ?? 0,
    failures: runSlots[activeWorkspaceId]?.failures,
    results: orderedBatchResults,
    previews: streamPreviewItems,
    resultGridOpen,
  });
  const showingLiveBatchGrid = runGrid.live;
  const showingResultGrid = runGrid.showing;
  const currentBatchIndex = currentImage ? navigationItems.findIndex((item) => item.id === currentImage.id) : -1;
  const canNavigateBatchResults = currentBatchIndex >= 0 && navigationItems.length > 1;

  // Hold-space-for-pan: while space is held, override tool to "pan".
  const [spacePan, setSpacePan] = useState(false);
  const effectiveTool = spacePan ? "pan" : tool;

  const stageRef = useRef<Konva.Stage | null>(null);
  const imageLayerRef = useRef<Konva.Layer | null>(null);
  const roRef = useRef<ResizeObserver | null>(null);

  const currentImageURL = historyFullSrc(currentImage, null);
  const image = useImageFromSource(currentImage?.imageBlob ?? null, currentImage?.imageB64, currentImageURL);
  const animated = isGIFImage(currentImage);
  const importedMaskImage = useImageFromSource(null, undefined, maskDataURL);

  useEffect(() => {
    if (!currentImage?.previewOnly) return;
    if (currentImage.fullUrl || currentImage.imageId || currentImage.imageB64 || currentImage.imageBlob) return;
    if (currentImage.id.startsWith("preview-")) return;

    let cancelled = false;
    const selectedId = currentImage.id;
    void useStudioStore.getState().materializeCurrentImage(currentImage).then((full) => {
      if (cancelled || !full || full.previewOnly) return;
      if (useStudioStore.getState().currentImage?.id !== selectedId) return;
      setField("currentImage", full);
    }).catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [
    currentImage?.id,
    currentImage?.previewOnly,
    currentImage?.fullUrl,
    currentImage?.imageId,
    currentImage?.imageB64,
    currentImage?.imageBlob,
    setField,
  ]);

  // ★ Measure the OUTER wrapper (.stage-host) — which is a normal grid item
  // bounded by its parent shell — instead of the inner absolute container.
  // This breaks the feedback loop where the Konva canvas width (= hostSize.w)
  // would otherwise expand its parent in normal flow and push hostSize → ∞.
  const [hostSize, setHostSize] = useState({ w: 0, h: 0 });
  const hostRef = useCallback((node: HTMLDivElement | null) => {
    if (roRef.current) { roRef.current.disconnect(); roRef.current = null; }
    if (!node) return;
    const update = () => {
      const w = node.clientWidth;
      const h = node.clientHeight;
      if (w > 0 && h > 0) setHostSize({ w, h });
    };
    update();
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(update);
      ro.observe(node);
      roRef.current = ro;
      return;
    }
    window.addEventListener("resize", update);
    roRef.current = {
      disconnect: () => window.removeEventListener("resize", update),
    } as ResizeObserver;
  }, []);

  // Plain function — not useMemo — so it is always computed with the very
  // latest hostSize / image references on every render. Avoids the closure
  // race we saw with useMemo deps.
  // 扩图时按画框来算,框比原图大,整个框都要看得见。
  function computeFit(img: HTMLImageElement | null, hw: number, hh: number) {
    if (!img || hw === 0 || hh === 0) return { scale: 1, x: 0, y: 0, w: 0, h: 0 };
    const pad = 40;
    const bounds = tool === "outpaint" && outpaintDraft
      ? outpaintFrameRect(outpaintDraft.image, outpaintDraft.insets)
      : { x: 0, y: 0, width: img.width, height: img.height };
    const sw = (hw - pad * 2) / bounds.width;
    const sh = (hh - pad * 2) / bounds.height;
    const scale = Math.min(sw, sh, 1);
    const w = bounds.width * scale;
    const h = bounds.height * scale;
    // x / y 是原图左上角的位置:画框往外时要把这段偏移减回去。
    return {
      scale,
      x: (hw - w) / 2 - bounds.x * scale,
      y: (hh - h) / 2 - bounds.y * scale,
      w,
      h,
    };
  }
  const fit = computeFit(image, hostSize.w, hostSize.h);

  // `userView` only holds explicit user manipulation (pan / wheel zoom).
  // The effective view is `userView ?? fit`, so the displayed image is always
  // centered by default. userView is reset whenever currentImage.id changes.
  const [userView, setUserView] = useState<{ scale: number; x: number; y: number } | null>(null);
  const view = userView ?? { scale: fit.scale, x: fit.x, y: fit.y };
  // The view the next wheel or pinch step builds on. setView updates it at
  // once, so a burst of events (trackpad momentum) that arrives before React
  // renders again still adds up instead of each starting from the same view.
  const latestViewRef = useRef(view);
  latestViewRef.current = view;

  // Imperatively push the latest fit onto the Konva Stage *after* React commits
  // and *before* paint. This is the belt-and-suspenders fix: even if React
  // props somehow lag a frame behind, this guarantees the visible stage is at
  // the right position whenever image / hostSize / userView changes.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.x(view.x);
    stage.y(view.y);
    stage.scaleX(view.scale);
    stage.scaleY(view.scale);
    stage.batchDraw();
    setField("viewZoom", view.scale);
  }, [view.x, view.y, view.scale, image, hostSize.w, hostSize.h]);

  // Double-click on the stage: cycle between fit and 100%.
  function onStageDblClick() {
    if (!image || hostSize.w === 0) return;
    if (!userView || Math.abs(userView.scale - 1) > 0.001) {
      // Currently fit (or not at 100%) → snap to 100% centred on image.
      const cx = (hostSize.w - image.width) / 2;
      const cy = (hostSize.h - image.height) / 2;
      setUserView({ scale: 1, x: cx, y: cy });
    } else {
      setUserView(null); // back to fit
    }
  }

  // Local "in-flight" stroke buffer — only the completed strokes live in the
  // store (so we don't spam zustand on every mousemove). Forces re-render via
  // a tick counter when the in-progress stroke needs to redraw.
  const drawingRef = useRef<{ active: boolean; current: Stroke | null }>({ active: false, current: null });
  const previousImageIDRef = useRef(currentImage?.id);
  const previousCanvasResetTickRef = useRef(canvasViewResetTick);
  const [, setDrawingTick] = useState(0);
  const [maskCursor, setMaskCursor] = useState<{ x: number; y: number } | null>(null);

  // 扩图:拖画框的边或角。按下时记下起点、那一刻的四边距和视图,之后按位移重算。
  // 拖动期间视图定住不跟着画框重新适应:不然框一变大视图就缩、居中,鼠标底下的
  // 坐标跟着跑,框会比鼠标跑得快。移动和松手挂在 window 上,指针拖出画布也接着算,
  // 松手再对齐出图比例、适应整个画框。鼠标悬到把手上时换成对应的缩放光标。
  type OutpaintDrag = {
    handle: OutpaintHandle;
    insets: OutpaintInsets;
    image: { width: number; height: number };
    x: number;
    y: number;
    view: { scale: number; x: number; y: number };
  };
  const outpaintDragRef = useRef<OutpaintDrag | null>(null);
  const outpaintDragCleanupRef = useRef<(() => void) | null>(null);
  const [outpaintHandle, setOutpaintHandle] = useState<OutpaintHandle | null>(null);

  function outpaintHandleAt(point: { x: number; y: number }): OutpaintHandle | null {
    if (!outpaintDraft) return null;
    const frame = outpaintFrameRect(outpaintDraft.image, outpaintDraft.insets);
    return outpaintHandleAtPoint(point, frame, OUTPAINT_GRAB_PX / view.scale);
  }

  function startOutpaintDrag(state: OutpaintDrag) {
    const container = stageRef.current?.container();
    if (!container) return;
    outpaintDragCleanupRef.current?.();
    outpaintDragRef.current = state;
    setOutpaintHandle(state.handle);
    setView(state.view);
    const move = (event: MouseEvent) => {
      const current = outpaintDragRef.current;
      if (!current) return;
      const rect = container.getBoundingClientRect();
      const x = (event.clientX - rect.left - current.view.x) / current.view.scale;
      const y = (event.clientY - rect.top - current.view.y) / current.view.scale;
      useStudioStore.getState().setOutpaintInsets(resizeOutpaintInsets(
        current.image,
        current.insets,
        current.handle,
        { dx: x - current.x, dy: y - current.y },
      ));
    };
    const detach = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", finish);
      outpaintDragCleanupRef.current = null;
      outpaintDragRef.current = null;
    };
    function finish() {
      const dragging = !!outpaintDragRef.current;
      detach();
      if (!dragging) return;
      setOutpaintHandle(null);
      useStudioStore.getState().commitOutpaintInsets();
      setUserView(null);
    }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", finish);
    outpaintDragCleanupRef.current = detach;
  }

  useEffect(() => () => outpaintDragCleanupRef.current?.(), []);

  // Annotation drag state.
  const [drag, setDrag] = useState<null | { kind: "rect" | "arrow" | "freehand" | "text"; sx: number; sy: number; x: number; y: number }>(null);
  const [canvasMenu, setCanvasMenu] = useState<null | { x: number; y: number }>(null);

  useEffect(() => {
    const imageChanged = previousImageIDRef.current !== currentImage?.id;
    previousImageIDRef.current = currentImage?.id;
    setUserView(null);
    if (imageChanged) {
      const store = useStudioStore.getState();
      // 扩图的画框是按上一张图的尺寸量的,换了图就丢掉。
      if (store.tool === "outpaint") store.cancelOutpaint();
      // 蒙版已经指向新这张图时(扩图确定后就是这样)不要清:它就是为这张图做的。
      const maskKeepsTarget = !!currentImage?.savedPath && store.maskTargetPath === currentImage.savedPath;
      if (!maskKeepsTarget) {
        useStudioStore.setState({
          maskDataURL: null,
          maskTargetPath: null,
          strokes: [],
          annotations: [],
          selectedAnnotationId: null,
          undoStack: [],
          redoStack: [],
        });
      }
    }
    drawingRef.current = { active: false, current: null };
    setMaskCursor(null);
  }, [currentImage?.id]);

  // Transform actions keep the history id but change the underlying pixels
  // and coordinate system. Skip the initial mount so layout remounts such as
  // Android fullscreen do not destroy an existing draft.
  useEffect(() => {
    const canvasChanged = previousCanvasResetTickRef.current !== canvasViewResetTick;
    previousCanvasResetTickRef.current = canvasViewResetTick;
    if (!canvasChanged) return;
    setUserView(null);
    useStudioStore.setState({
      maskDataURL: null,
      maskTargetPath: null,
      strokes: [],
      annotations: [],
      selectedAnnotationId: null,
      undoStack: [],
      redoStack: [],
    });
    drawingRef.current = { active: false, current: null };
    setMaskCursor(null);
  }, [canvasViewResetTick]);

  useEffect(() => {
    setUserView(null);
    drawingRef.current = { active: false, current: null };
    setMaskCursor(null);
  }, [fullscreen]);

  // 进出扩图都回到自动适应:画框比原图大,之前手动缩放过的话框会跑到视野外。
  useEffect(() => {
    setUserView(null);
  }, [tool === "outpaint"]);

  // setView is the only writer of userView. Treat any explicit pan/zoom as a
  // user override; auto-recenter happens by resetting to null elsewhere.
  function setView(v: { scale: number; x: number; y: number }) {
    latestViewRef.current = v;
    setUserView(v);
  }

  // Mouse wheel zoom around cursor. On a Mac the zoom follows the distance
  // scrolled, so trackpads and Magic Mice zoom smoothly; a sideways scroll
  // leaves the zoom alone everywhere.
  function onWheel(e: Konva.KonvaEventObject<WheelEvent>) {
    e.evt.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    const factor = isMac ? macWheelZoomFactor(e.evt) : wheelZoomFactor(e.evt);
    if (factor === 1) return;
    const current = latestViewRef.current;
    setView(zoomCanvasViewAt(current, pointer, current.scale * factor));
  }

  // Trackpad pinch on a Mac.
  const [canvasWrap, setCanvasWrap] = useState<HTMLDivElement | null>(null);
  useMacPinchZoom({ element: canvasWrap, enabled: isMac, getView: () => latestViewRef.current, setView });

  function stagePointerToImageCoord(): { x: number; y: number } | null {
    const stage = stageRef.current;
    if (!stage || !image) return null;
    const p = stage.getPointerPosition();
    if (!p) return null;
    return {
      x: (p.x - view.x) / view.scale,
      y: (p.y - view.y) / view.scale,
    };
  }

  function isInsideImage(point: { x: number; y: number }): boolean {
    return !!image && point.x >= 0 && point.y >= 0 && point.x <= image.width && point.y <= image.height;
  }

  // In-progress freehand annotation buffer (kept in ref to keep mousemove cheap).
  const freehandRef = useRef<number[] | null>(null);

  function onMouseDown(e: Konva.KonvaEventObject<MouseEvent>) {
    if (!image) return;
    const local = stagePointerToImageCoord();
    if (!local) return;
    if (effectiveTool === "outpaint") {
      const handle = outpaintHandleAt(local);
      if (!handle || !outpaintDraft) return;
      startOutpaintDrag({
        handle,
        insets: outpaintDraft.insets,
        image: outpaintDraft.image,
        x: local.x,
        y: local.y,
        view: { scale: view.scale, x: view.x, y: view.y },
      });
      return;
    }
    if (!isInsideImage(local)) return;
    if (effectiveTool === "mask") {
      drawingRef.current = { active: true, current: { points: [local.x, local.y], size: brushSize, erase: brushMode === "erase" } };
    } else if (effectiveTool === "annotate") {
      // Click on empty area while in annotate mode clears any selection.
      // Click on an annotation shape is handled by the shape's own onClick.
      const target = e.target;
      if (target === stageRef.current || target.getClassName?.() === "Image") {
        setField("selectedAnnotationId", null);
      }
      if (annotationKind === "freehand") {
        freehandRef.current = [local.x, local.y];
        setDrawingTick((n) => n + 1);
      } else if (annotationKind === "text") {
        // Text annotations are created via a prompt on mouse down (no drag).
        const text = window.prompt("文字标注内容:");
        if (text && text.trim()) {
          addAnnotation({
            id: crypto.randomUUID(),
            kind: "text",
            x: local.x,
            y: local.y,
            text: text.trim(),
            color: annotationColor,
          });
        }
      } else {
        setDrag({ kind: annotationKind, sx: local.x, sy: local.y, x: local.x, y: local.y });
      }
    }
  }

  function openCanvasMenu(e: Konva.KonvaEventObject<PointerEvent>) {
    if (!currentImage) return;
    e.evt.preventDefault();
    setCanvasMenu({ x: e.evt.clientX, y: e.evt.clientY });
  }

  const canvasMenuItems: MenuItem[] = currentImage ? [
    { label: "查看详情", icon: "ℹ", onClick: () => void useStudioStore.getState().openResultDetail(currentImage) },
    { label: "另存为", icon: "💾", onClick: () => void useStudioStore.getState().saveCurrentImageAs() },
    {
      label: modeLabelForMenu(currentImage),
      icon: "→",
      onClick: () => void useStudioStore.getState().reuseAsSource(currentImage),
    },
    { separatorBefore: true, label: "清空画板", icon: "✕", onClick: () => useStudioStore.getState().setField("currentImage", null) },
  ] : [];

  function onMouseMove() {
    if (!image) return;
    const local = stagePointerToImageCoord();
    if (!local) return;
    if (effectiveTool === "outpaint") {
      // 拖动中由 window 上的监听接管,这里只管悬停时的光标。
      if (!outpaintDraft || outpaintDragRef.current) return;
      const hovered = outpaintHandleAt(local);
      if (hovered !== outpaintHandle) setOutpaintHandle(hovered);
      return;
    }
    const insideImage = isInsideImage(local);
    setMaskCursor(effectiveTool === "mask" && insideImage ? local : null);
    if (!insideImage) {
      if (effectiveTool === "mask" && drawingRef.current.active) finishMaskStroke();
      return;
    }
    if (effectiveTool === "mask" && drawingRef.current.active && drawingRef.current.current) {
      drawingRef.current.current.points.push(local.x, local.y);
      setDrawingTick((n) => n + 1);
    } else if (effectiveTool === "annotate" && annotationKind === "freehand" && freehandRef.current) {
      freehandRef.current.push(local.x, local.y);
      setDrawingTick((n) => n + 1);
    } else if (effectiveTool === "annotate" && drag) {
      setDrag({ ...drag, x: local.x, y: local.y });
    }
  }

  function onMouseUp() {
    // 扩图拖框由 window 上的监听收尾,松手时指针可能已经在画布外。
    if (outpaintDragRef.current) return;
    if (effectiveTool === "mask" && drawingRef.current.active) {
      finishMaskStroke();
    } else if (effectiveTool === "annotate" && annotationKind === "freehand" && freehandRef.current) {
      const pts = freehandRef.current;
      freehandRef.current = null;
      if (pts.length >= 4) {
        addAnnotation({
          id: crypto.randomUUID(),
          kind: "freehand",
          x: 0,
          y: 0,
          color: annotationColor,
          points: pts,
        });
      }
    } else if (effectiveTool === "annotate" && drag) {
      const w = drag.x - drag.sx;
      const h = drag.y - drag.sy;
      if (Math.abs(w) > 3 && Math.abs(h) > 3) {
        if (drag.kind === "rect") {
          addAnnotation({
            id: crypto.randomUUID(),
            kind: "rect",
            x: Math.min(drag.sx, drag.x),
            y: Math.min(drag.sy, drag.y),
            width: Math.abs(w),
            height: Math.abs(h),
            color: annotationColor,
          });
        } else if (drag.kind === "arrow") {
          addAnnotation({
            id: crypto.randomUUID(),
            kind: "arrow",
            x: drag.sx,
            y: drag.sy,
            width: drag.x - drag.sx,
            height: drag.y - drag.sy,
            color: annotationColor,
          });
        }
      }
      setDrag(null);
    }
  }

  function finishMaskStroke() {
    const finished = drawingRef.current.current;
    drawingRef.current = { active: false, current: null };
    if (finished) pushStroke(finished);
  }

  function onMouseLeave() {
    setMaskCursor(null);
    if (!outpaintDragRef.current) setOutpaintHandle(null);
    onMouseUp();
  }

  function resetView() {
    setUserView(null);
  }

  // Expose helpers via window for the toolbar reset buttons.
  useEffect(() => {
    (window as any).__canvasResetView = resetView;
    return () => {
      delete (window as any).__canvasResetView;
    };
  }, [fit.scale, fit.x, fit.y]);

  // Zoom presets from the toolbar: clamped like the wheel and centred on the
  // image, same as the double-click snap.
  useEffect(() => {
    (window as any).__canvasZoomTo = (scale: number) => {
      if (!image || hostSize.w === 0 || hostSize.h === 0) return;
      const next = Math.max(0.05, Math.min(8, scale));
      setUserView({
        scale: next,
        x: (hostSize.w - image.width * next) / 2,
        y: (hostSize.h - image.height * next) / 2,
      });
    };
    return () => {
      delete (window as any).__canvasZoomTo;
    };
  }, [image, hostSize.w, hostSize.h]);

  useCanvasShortcuts({
    brushSize,
    brushMode,
    canNavigateBatchResults,
    cancel,
    compareB,
    copyCurrentImage: () => {
      if (!currentImage) return;
      const copyPromise = useStudioStore.getState().materializeCurrentImage(currentImage).then((full) => (
        full.fullUrl
          ? copyImageURLToClipboard(full.fullUrl)
          : copyImageB64ToClipboard(full.imageB64 ?? "")
      ));
      copyPromise.then((ok) => {
        const pushToast = useStudioStore.getState().pushToast;
        if (ok) pushToast("已复制图片到剪贴板", "success");
        else pushToast("复制失败,当前运行环境拒绝写剪贴板", "error");
      });
    },
    currentImage,
    errorMessage,
    isMac,
    isRunning,
    navigateBatchResult: (delta) => {
      void stepBatchResult(delta);
    },
    redo,
    removeAnnotation,
    resetView,
    selectedAnnotationId,
    setBrushSize: (value) => setField("brushSize", value),
    setBrushMode: (value) => setField("brushMode", value),
    setCompareB,
    setErrorMessage: (value) => setField("errorMessage", value),
    toggleFullscreen,
    setSelectedAnnotationId: (value) => setField("selectedAnnotationId", value),
    setTool: (value) => {
      if (value === "mask") void activateMaskTool();
      else setField("tool", value);
    },
    tool,
    undo,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const isTyping = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (isTyping) return;
      if (e.code === "Space" && !e.repeat && !isModalDialogOpen()) {
        e.preventDefault();
        setSpacePan(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePan(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  // Host div is rendered unconditionally so its ref (and the ResizeObserver
  // attached to it) survives the empty-state → has-image transition. Previously
  // the empty branch had its own <div ref={hostRef}>, the host unmounted on
  // first generate, and the observer kept reporting the stale initial size.
  return (
    <>
      <div
        ref={hostRef}
        className={`stage-host ${currentImage ? "has-image" : ""}`}
        style={{ cursor: !currentImage
          ? "default"
          : effectiveTool === "pan"
            ? (spacePan ? "grabbing" : "grab")
            : effectiveTool === "outpaint"
              ? (outpaintHandle ? OUTPAINT_HANDLE_CURSORS[outpaintHandle] : "default")
              : effectiveTool === "mask" && maskCursor
                ? "none"
                : "crosshair" }}
      >
        {!currentImage && !showingResultGrid && (emptyState ?? <EmptyState />)}
        {streamPreview && currentImage && !showingLiveBatchGrid ? (
          <div className="stream-preview-overlay">
            {streamBadge ?? <StreamPreviewBadge />}
          </div>
        ) : null}
        {dragHandle && !showingResultGrid && currentImage ? (
          <DragExportHandle
            item={currentImage}
            sourceURL={currentImageURL}
            className="stage-drag-export"
          />
        ) : null}
        {showingResultGrid && (
          <ResultGrid
            items={orderedBatchResults}
            slots={runGrid.slots}
            currentId={currentImage?.id ?? null}
            onSelect={selectBatchResult}
            onClose={closeResultGrid}
            showClose={!showingLiveBatchGrid}
            title={runGridTitle(runGrid)}
            livePreview={showingLiveBatchGrid}
          />
        )}
        {!showingResultGrid && currentImage && compareB && (
          <CompareOverlay
            aBlob={currentImage.imageBlob ?? null}
            aB64={currentImage.imageB64}
            aUrl={currentImageURL}
            bBlob={compareB.imageBlob ?? null}
            bB64={compareB.imageB64}
            bUrl={historyFullSrc(compareB, null)}
            split={compareSplit}
            onSplit={setCompareSplit}
            aLabel="当前图"
            bLabel={compareB.id.startsWith("source-preview:") ? "参考图" : "对比图"}
          />
        )}
        {!showingResultGrid && currentImage && !compareB && hostSize.w > 0 && hostSize.h > 0 && (
        // The Stage canvas is wrapped in an absolutely positioned container so
        // its (potentially very large) layout footprint cannot push back on the
        // stage-host's grid-derived width. stage-host stays bounded by the grid
        // track; this wrapper takes whatever size stage-host gives it via inset:0.
        <div ref={setCanvasWrap} className="stage-canvas-wrap" style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
        {animated && image ? <AnimatedCanvasImage image={image} stageRef={stageRef} view={view} /> : null}
        <Stage
          ref={stageRef}
          width={hostSize.w}
          height={hostSize.h}
          x={view.x}
          y={view.y}
          scaleX={view.scale}
          scaleY={view.scale}
          draggable={effectiveTool === "pan"}
          onDragEnd={(e) => setView({ ...view, x: e.target.x(), y: e.target.y() })}
          onWheel={onWheel}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={onMouseUp}
          onMouseLeave={onMouseLeave}
          onDblClick={onStageDblClick}
          onContextMenu={openCanvasMenu}
        >
          <Layer ref={imageLayerRef}>
            {image && !animated && <KonvaImage image={image} listening={false} />}
          </Layer>

          {image ? (
            <MaskOverlayLayer
              image={image}
              baseMaskImage={importedMaskImage}
              strokes={strokes}
              draft={drawingRef.current.current ? {
                ...drawingRef.current.current,
                points: drawingRef.current.current.points.slice(),
              } : null}
              visible={maskVisible}
              opacity={maskOpacity}
              cursor={maskCursor}
              showCursor={effectiveTool === "mask" && !spacePan}
              brushSize={brushSize}
              brushMode={brushMode}
              viewScale={view.scale}
            />
          ) : null}

          {image && effectiveTool === "outpaint" && outpaintDraft ? (
            <OutpaintFrameLayer
              image={outpaintDraft.image}
              insets={outpaintDraft.insets}
              viewScale={view.scale}
              viewport={{ x: view.x, y: view.y, width: hostSize.w, height: hostSize.h }}
              activeHandle={outpaintHandle}
            />
          ) : null}

          <Layer>
            {annotations.map((a) => (
              <AnnotationShape
                key={a.id}
                annotation={a}
                selected={selectedAnnotationId === a.id}
                onSelect={() => setField("selectedAnnotationId", a.id)}
              />
            ))}
            {drag && drag.kind === "rect" && (
              <Rect
                x={Math.min(drag.sx, drag.x)}
                y={Math.min(drag.sy, drag.y)}
                width={Math.abs(drag.x - drag.sx)}
                height={Math.abs(drag.y - drag.sy)}
                stroke={annotationColor}
                strokeWidth={2 / view.scale}
                dash={[6 / view.scale, 4 / view.scale]}
                listening={false}
              />
            )}
            {drag && drag.kind === "arrow" && (
              <Arrow
                points={[drag.sx, drag.sy, drag.x, drag.y]}
                stroke={annotationColor}
                strokeWidth={2 / view.scale}
                fill={annotationColor}
                pointerLength={12 / view.scale}
                pointerWidth={12 / view.scale}
                listening={false}
              />
            )}
            {freehandRef.current && freehandRef.current.length >= 4 && (
              <Line
                // 同上:.slice() 强制每帧新引用,绕过 react-konva 的浅比较跳更新。
                points={freehandRef.current.slice()}
                stroke={annotationColor}
                strokeWidth={3 / view.scale}
                lineCap="round"
                lineJoin="round"
                tension={0.4}
                listening={false}
              />
            )}
          </Layer>
        </Stage>
        </div>
        )}
      </div>
      {canvasMenu && currentImage ? (
        <ContextMenu
          x={canvasMenu.x}
          y={canvasMenu.y}
          items={canvasMenuItems}
          onClose={() => setCanvasMenu(null)}
        />
      ) : null}
    </>
  );
}

export const CanvasStage = memo(CanvasStageContent);

function modeLabelForMenu(item: HistoryItem) {
  return item.mode === "edit" ? "设为继续编辑源图" : "设为图生图源图";
}
