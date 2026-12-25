import { useEffect, useLayoutEffect } from "react";
import {
  Brush,
  Ellipsis,
  Eye,
  EyeOff,
  FlipHorizontal,
  FlipVertical,
  Hand,
  Info,
  PaintBucket,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Square,
  Trash2,
  Type as TypeIcon,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import { useStudioFields } from "../../../../state/useStudioFields";
import { ANNOTATION_COLORS, type AnnotationKind, type UpstreamProvider } from "../../../../types/domain";
import { useChat } from "../contracts";

export function providerDoesNotSupportMask(provider: UpstreamProvider) {
  return provider === "google" || provider === "grok";
}

type ToolbarProps = {
  onOpenMore: () => void;
};

export function BenchToolbar({ onOpenMore }: ToolbarProps) {
  const { chat } = useChat();
  const {
    currentImage,
    sources,
    provider,
    batchProcess,
    tool,
    brushSize,
    brushMode,
    annotationKind,
    annotationColor,
    annotations,
    maskDataURL,
    strokes,
    undoStack,
    redoStack,
    isRunning,
    setField,
    activateMaskTool,
    invertMask,
    resetMask,
    clearAnnotations,
    reorderSources,
    undo,
    redo,
  } = useStudioFields([
    "currentImage",
    "sources",
    "provider",
    "batchProcess",
    "tool",
    "brushSize",
    "brushMode",
    "annotationKind",
    "annotationColor",
    "annotations",
    "maskDataURL",
    "strokes",
    "undoStack",
    "redoStack",
    "isRunning",
    "setField",
    "activateMaskTool",
    "invertMask",
    "resetMask",
    "clearAnnotations",
    "reorderSources",
    "undo",
    "redo",
  ]);

  const hasImage = !!currentImage;
  const hasMask = !!maskDataURL || strokes.some((s) => !s.erase);
  const maskUnsupported = providerDoesNotSupportMask(provider);
  const maskDisabled = !hasImage || maskUnsupported || batchProcess.enabled;
  const locked = chat.busy || isRunning || chat.running.has(chat.current);

  useEffect(() => {
    if (tool === "mask" && (maskUnsupported || batchProcess.enabled)) {
      setField("tool", "pan");
    }
  }, [tool, maskUnsupported, batchProcess.enabled, setField]);

  function activateAnnotate(kind: AnnotationKind) {
    if (!hasImage || locked) return;
    if (annotations.length === 0 && currentImage?.savedPath) {
      const idx = sources.findIndex((s) => s.path === currentImage.savedPath);
      if (idx > 0) reorderSources(idx, 0);
      else if (idx < 0) void chat.attach(currentImage);
    }
    setField("annotationKind", kind);
    setField("tool", "annotate");
  }

  const sliderPct = Math.max(0, Math.min(100, ((brushSize - 5) / (120 - 5)) * 100));

  return (
    <>
      {maskUnsupported && (
        <div className="isc-bench-sub-note" role="note">
          当前画图服务（{provider === "google" ? "Google" : "Grok"}）不支持蒙版局部重画
        </div>
      )}

      {tool === "mask" && hasImage && !maskUnsupported && (
        <div className="isc-bench-subtools" aria-label="蒙版工具选项">
          <span className="isc-bench-sub-lbl">笔刷</span>
          <div className="isc-bench-slider">
            <div className="isc-bench-slider-track">
              <div className="isc-bench-slider-fill" style={{ width: `${sliderPct}%` }} />
            </div>
            <input
              type="range"
              aria-label="笔刷大小"
              min={5}
              max={120}
              value={brushSize}
              onChange={(e) => setField("brushSize", Number(e.target.value))}
            />
          </div>
          <span className="isc-bench-sub-val">{brushSize}</span>
          <button
            type="button"
            className="isc-bench-pill"
            aria-pressed={brushMode === "paint"}
            onClick={() => setField("brushMode", "paint")}
          >
            画
          </button>
          <button
            type="button"
            className="isc-bench-pill"
            aria-pressed={brushMode === "erase"}
            onClick={() => setField("brushMode", "erase")}
          >
            擦
          </button>
          <button type="button" className="isc-bench-pill" disabled={locked} onClick={() => void invertMask()}>
            反选
          </button>
          <button type="button" className="isc-bench-pill" disabled={!hasMask || locked} onClick={resetMask}>
            清空
          </button>
        </div>
      )}

      {tool === "annotate" && hasImage && (
        <div className="isc-bench-subtools" aria-label="标注工具选项">
          {annotationKind !== "text" ? (
            <>
              {(
                [
                  ["rect", "矩形"],
                  ["arrow", "箭头"],
                  ["freehand", "画笔"],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  className="isc-bench-pill"
                  aria-pressed={annotationKind === kind}
                  onClick={() => setField("annotationKind", kind)}
                >
                  {label}
                </button>
              ))}
            </>
          ) : (
            <span className="isc-bench-sub-lbl">点画布添字</span>
          )}
          <div className="isc-bench-colors" aria-label="标注颜色">
            {ANNOTATION_COLORS.slice(0, 5).map((color) => (
              <button
                key={color}
                type="button"
                className="isc-bench-color"
                aria-label={`颜色 ${color}`}
                aria-pressed={annotationColor === color}
                style={{ backgroundColor: color }}
                onClick={() => setField("annotationColor", color)}
              />
            ))}
          </div>
          <button
            type="button"
            className="isc-bench-pill"
            disabled={annotations.length === 0}
            onClick={clearAnnotations}
          >
            清空
          </button>
        </div>
      )}

      <div className="isc-bench-toolbar" role="toolbar" aria-label="画布工具">
        <button
          type="button"
          className="isc-bench-tl"
          aria-pressed={tool === "pan"}
          disabled={!hasImage || locked}
          onClick={() => setField("tool", "pan")}
        >
          <Hand size={20} strokeWidth={1.75} />
          <small>移动</small>
        </button>
        <button
          type="button"
          className="isc-bench-tl"
          aria-pressed={tool === "mask"}
          disabled={maskDisabled || locked}
          title={maskUnsupported ? "当前画图服务不支持蒙版" : undefined}
          onClick={() => void activateMaskTool()}
        >
          <Brush size={20} strokeWidth={1.75} />
          <small>蒙版</small>
        </button>
        <button
          type="button"
          className="isc-bench-tl"
          aria-pressed={tool === "annotate" && annotationKind !== "text"}
          disabled={!hasImage || locked}
          onClick={() => activateAnnotate(annotationKind === "text" ? "rect" : annotationKind)}
        >
          <Square size={20} strokeWidth={1.75} />
          <small>标注</small>
        </button>
        <button
          type="button"
          className="isc-bench-tl"
          aria-pressed={tool === "annotate" && annotationKind === "text"}
          disabled={!hasImage || locked}
          onClick={() => activateAnnotate("text")}
        >
          <TypeIcon size={20} strokeWidth={1.75} />
          <small>文字</small>
        </button>

        <span className="isc-bench-div" aria-hidden="true" />

        <button
          type="button"
          className="isc-bench-tl isc-bench-tl-sm"
          aria-label="撤销"
          disabled={undoStack.length === 0 || locked}
          onClick={undo}
        >
          <Undo2 size={20} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="isc-bench-tl isc-bench-tl-sm"
          aria-label="重做"
          disabled={redoStack.length === 0 || locked}
          onClick={redo}
        >
          <Redo2 size={20} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="isc-bench-tl isc-bench-tl-sm"
          aria-label="更多工具"
          onClick={onOpenMore}
        >
          <Ellipsis size={20} strokeWidth={1.75} />
        </button>
      </div>
    </>
  );
}

export function BenchMoreSheet({ onClose }: { onClose: () => void }) {
  const { nav, chat } = useChat();
  const {
    currentImage,
    provider,
    batchProcess,
    maskDataURL,
    strokes,
    maskVisible,
    maskOpacity,
    annotations,
    isRunning,
    setField,
    rotateCurrent,
    flipCurrent,
    importMaskImage,
    fillMask,
    clearAnnotations,
    saveCurrentImageAs,
    openResultDetail,
  } = useStudioFields([
    "currentImage",
    "provider",
    "batchProcess",
    "maskDataURL",
    "strokes",
    "maskVisible",
    "maskOpacity",
    "annotations",
    "isRunning",
    "setField",
    "rotateCurrent",
    "flipCurrent",
    "importMaskImage",
    "fillMask",
    "clearAnnotations",
    "saveCurrentImageAs",
    "openResultDetail",
  ]);

  useLayoutEffect(() => nav.register("bench-more", onClose), [nav, onClose]);

  const hasImage = !!currentImage;
  const hasSavedPath = !!currentImage?.savedPath;
  const hasMask = !!maskDataURL || strokes.some((s) => !s.erase);
  const maskDisabled = !hasImage || providerDoesNotSupportMask(provider) || batchProcess.enabled;
  const locked = chat.busy || isRunning || chat.running.has(chat.current);
  const opacityPct = Math.round(maskOpacity * 100);
  const opacityFill = Math.max(0, Math.min(100, ((opacityPct - 10) / (90 - 10)) * 100));

  function runAndClose(action: () => void | Promise<void>) {
    onClose();
    void action();
  }

  return (
    <>
      <div className="isc-bench-scrim" aria-hidden="true" onClick={onClose} />
      <section role="dialog" aria-modal="true" aria-label="更多工具" className="isc-bench-sheet">
        <button type="button" className="isc-sheet-dismiss" aria-label="关闭更多工具" onClick={onClose}>
          <span className="isc-handle" />
        </button>
        <header className="isc-sheet-head">
          <h2>更多画布操作</h2>
          <button type="button" className="isc-icon" aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        <div className="isc-bench-more-grid">
          <button
            type="button"
            className="isc-bench-more-btn"
            disabled={!hasSavedPath || locked}
            onClick={() => runAndClose(() => rotateCurrent(-90))}
          >
            <RotateCcw size={18} />
            左转 90°
          </button>
          <button
            type="button"
            className="isc-bench-more-btn"
            disabled={!hasSavedPath || locked}
            onClick={() => runAndClose(() => rotateCurrent(90))}
          >
            <RotateCw size={18} />
            右转 90°
          </button>
          <button
            type="button"
            className="isc-bench-more-btn"
            disabled={!hasSavedPath || locked}
            onClick={() => runAndClose(() => flipCurrent(true))}
          >
            <FlipHorizontal size={18} />
            水平翻转
          </button>
          <button
            type="button"
            className="isc-bench-more-btn"
            disabled={!hasSavedPath || locked}
            onClick={() => runAndClose(() => flipCurrent(false))}
          >
            <FlipVertical size={18} />
            竖直翻转
          </button>
          <button
            type="button"
            className="isc-bench-more-btn"
            disabled={maskDisabled || locked}
            onClick={() => runAndClose(importMaskImage)}
          >
            <Upload size={18} />
            导入蒙版
          </button>
          <button
            type="button"
            className="isc-bench-more-btn"
            disabled={maskDisabled || locked}
            onClick={() => runAndClose(fillMask)}
          >
            <PaintBucket size={18} />
            全选蒙版
          </button>
          <button
            type="button"
            className="isc-bench-more-btn"
            disabled={!hasMask}
            onClick={() => setField("maskVisible", !maskVisible)}
          >
            {maskVisible ? <EyeOff size={18} /> : <Eye size={18} />}
            {maskVisible ? "隐藏蒙版" : "显示蒙版"}
          </button>
          <button
            type="button"
            className="isc-bench-more-btn"
            disabled={annotations.length === 0 || locked}
            onClick={() => runAndClose(clearAnnotations)}
          >
            <Trash2 size={18} />
            清空标注
          </button>
        </div>

        <div className="isc-bench-more-row">
          <span>蒙版透明度</span>
          <div className="isc-bench-slider">
            <div className="isc-bench-slider-track">
              <div className="isc-bench-slider-fill" style={{ width: `${opacityFill}%` }} />
            </div>
            <input
              type="range"
              aria-label="蒙版透明度"
              min={10}
              max={90}
              value={opacityPct}
              disabled={!hasMask}
              onChange={(e) => setField("maskOpacity", Number(e.target.value) / 100)}
            />
          </div>
          <strong>{opacityPct}%</strong>
        </div>

        <div className="isc-bench-more-grid">
          <button
            type="button"
            className="isc-bench-more-btn"
            disabled={!hasImage}
            onClick={() => runAndClose(saveCurrentImageAs)}
          >
            <Save size={18} />
            另存为
          </button>
          <button
            type="button"
            className="isc-bench-more-btn"
            disabled={!hasImage}
            onClick={() => currentImage && runAndClose(() => openResultDetail(currentImage))}
          >
            <Info size={18} />
            查看详情
          </button>
          <button
            type="button"
            className="isc-bench-more-btn"
            data-danger="true"
            disabled={!hasImage || locked}
            onClick={() => runAndClose(() => setField("currentImage", null))}
          >
            <Trash2 size={18} />
            清空画布
          </button>
        </div>
      </section>
    </>
  );
}
