import {
  Contrast, Crop, Eraser, Eye, EyeOff, MoveUpRight, Paintbrush, PaintBucket, Pencil,
  Square, Trash2, Type as TypeIcon, Upload,
} from "lucide-react";
import type React from "react";
import { useStudioFields } from "../../../state/useStudioFields";
import { ANNOTATION_COLORS } from "../../../types/domain";
import type { Annotation } from "../../../types/domain";
import { WbOutpaintOptions } from "./WbOutpaintOptions";
import { Seg } from "./wbPrimitives";

// Colour names for the annotation swatches, in ANNOTATION_COLORS order.
const COLOR_LABELS: Record<string, string> = {
  "#ff4d4d": "红色",
  "#ff9c00": "橙色",
  "#ffd400": "黄色",
  "#7bd400": "绿色",
  "#00c8ff": "青色",
  "#4d7cff": "蓝色",
  "#a060ff": "紫色",
  "#ff60c8": "粉色",
};

// Second row under the toolbar: only the selected tool's own options.
export function WbOptionsBar() {
  const { currentImage, tool } = useStudioFields(["currentImage", "tool"]);
  if (!currentImage) return null;
  if (tool === "mask") return <WbMaskOptions />;
  if (tool === "annotate") return <WbAnnotateOptions />;
  if (tool === "outpaint") return <WbOutpaintOptions />;
  return null;
}

function WbMaskOptions() {
  const {
    brushMode, brushSize, maskDataURL, maskOpacity, maskVisible, strokes,
    setField, fillMask, invertMask, importMaskImage, resetMask,
  } = useStudioFields([
    "brushMode", "brushSize", "maskDataURL", "maskOpacity", "maskVisible", "strokes",
    "setField", "fillMask", "invertMask", "importMaskImage", "resetMask",
  ]);
  const hasMask = !!maskDataURL || strokes.some((stroke) => !stroke.erase);
  const overlayPercent = Math.round(maskOpacity * 100);

  return (
    <div className="wb-optbar is-mask">
      <Seg
        value={brushMode}
        size="sm"
        ariaLabel="蒙版画笔模式"
        options={[
          { value: "paint", label: <><Paintbrush className="wb-sm" /><span className="wb-t">画笔</span></>, ariaLabel: "画笔", tip: "画笔|涂出要改的区域" },
          { value: "erase", label: <><Eraser className="wb-sm" /><span className="wb-t">橡皮</span></>, ariaLabel: "橡皮", tip: "橡皮|擦掉已涂的蒙版" },
        ]}
        onChange={(mode) => setField("brushMode", mode)}
      />
      <span className="wb-sep" />
      <span className="wb-opt-lbl">大小</span>
      <input
        type="range"
        min={5}
        max={120}
        value={brushSize}
        aria-label="画笔大小"
        onChange={(event) => setField("brushSize", Number(event.target.value))}
      />
      <span className="wb-optbar-val wb-num">{brushSize} px</span>
      <span className="wb-sep" />
      <span className="wb-opt-lbl">浓度</span>
      <input
        type="range"
        className="wb-range-sm"
        min={10}
        max={90}
        value={overlayPercent}
        disabled={!hasMask}
        aria-label="蒙版浓度"
        onChange={(event) => setField("maskOpacity", Number(event.target.value) / 100)}
      />
      <span className="wb-optbar-val wb-num">{overlayPercent}%</span>
      <span className="wb-sep" />
      <button type="button" className="wb-btn-ghost" aria-label="全选" data-tip="全选|整张图都可以改" onClick={() => void fillMask()}>
        <PaintBucket className="wb-sm" />
        <span className="wb-t">全选</span>
      </button>
      <button type="button" className="wb-btn-ghost" aria-label="反选" data-tip="反选|交换可改和保留的区域" onClick={() => void invertMask()}>
        <Contrast className="wb-sm" />
        <span className="wb-t">反选</span>
      </button>
      <button type="button" className="wb-btn-ghost" aria-label="导入蒙版" data-tip="导入|选一张黑白蒙版图" onClick={() => void importMaskImage()}>
        <Upload className="wb-sm" />
        <span className="wb-t">导入</span>
      </button>
      <button
        type="button"
        className="wb-btn-ghost"
        aria-label="显示蒙版"
        aria-pressed={maskVisible}
        disabled={!hasMask}
        data-tip="显示蒙版|只影响画布上的显示"
        onClick={() => setField("maskVisible", !maskVisible)}
      >
        {maskVisible ? <Eye className="wb-sm" /> : <EyeOff className="wb-sm" />}
        <span className="wb-t">显示蒙版</span>
      </button>
      <span className="wb-grow" />
      <span className="wb-hint">涂出要改的区域，生成时只改这里</span>
      <button type="button" className="wb-btn-ghost is-danger" aria-label="清空蒙版" data-tip="清空蒙版" disabled={!hasMask} onClick={resetMask}>
        <Trash2 className="wb-sm" />
        <span className="wb-t">清空</span>
      </button>
    </div>
  );
}

function WbAnnotateOptions() {
  const { annotationColor, annotationKind, annotations, selectedAnnotationId, setField, clearAnnotations, cropToRect } = useStudioFields([
    "annotationColor", "annotationKind", "annotations", "selectedAnnotationId", "setField", "clearAnnotations", "cropToRect",
  ]);
  const selectedRect = selectedRectAnnotation(annotations, selectedAnnotationId);

  return (
    <div className="wb-optbar">
      <Seg
        value={annotationKind}
        size="sm"
        ariaLabel="标注形状"
        options={[
          { value: "rect", label: <><Square className="wb-sm" /><span className="wb-t">矩形</span></>, ariaLabel: "矩形", tip: "矩形" },
          { value: "arrow", label: <><MoveUpRight className="wb-sm" /><span className="wb-t">箭头</span></>, ariaLabel: "箭头", tip: "箭头" },
          { value: "freehand", label: <><Pencil className="wb-sm" /><span className="wb-t">自由画</span></>, ariaLabel: "自由画", tip: "自由画" },
          { value: "text", label: <><TypeIcon className="wb-sm" /><span className="wb-t">文字</span></>, ariaLabel: "文字", tip: "文字" },
        ]}
        onChange={(kind) => setField("annotationKind", kind)}
      />
      <span className="wb-sep" />
      <div className="wb-swatches" role="group" aria-label="标注颜色">
        {ANNOTATION_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className="wb-swatch"
            style={{ "--c": color } as React.CSSProperties}
            aria-pressed={annotationColor === color}
            aria-label={COLOR_LABELS[color] ?? color}
            onClick={() => setField("annotationColor", color)}
          />
        ))}
      </div>
      {selectedRect ? (
        <>
          <span className="wb-sep" />
          <button
            type="button"
            className="wb-btn-ghost"
            aria-label="裁出选中矩形"
            data-tip="裁出选中矩形|按框裁成新的源图"
            onClick={() => void cropToRect(selectedRect.x, selectedRect.y, selectedRect.width!, selectedRect.height!)}
          >
            <Crop className="wb-sm" />
            <span className="wb-t">裁出选中矩形</span>
          </button>
        </>
      ) : null}
      <span className="wb-grow" />
      <span className="wb-hint">标注会和图片一起发给上游</span>
      <button
        type="button"
        className="wb-btn-ghost is-danger"
        aria-label="清空标注"
        data-tip="清空标注"
        disabled={annotations.length === 0}
        onClick={clearAnnotations}
      >
        <Trash2 className="wb-sm" />
        <span className="wb-t">清空</span>
      </button>
    </div>
  );
}

// A selected rect annotation with a real size is the crop source.
export function selectedRectAnnotation(annotations: Annotation[], selectedAnnotationId: string | null): Annotation | null {
  if (!selectedAnnotationId) return null;
  const found = annotations.find((annotation) => annotation.id === selectedAnnotationId && annotation.kind === "rect");
  return found && found.width && found.height ? found : null;
}
