// 画布上的标注（矩形、箭头、画笔、文字）在原图分辨率上画成一张「标注说明图」，
// 和原图一起发出：第 1 张是要改的原图，第 2 张是同一张图加了标注，只用来指位置和要求。
//
// 这里是不碰画布的部分：线宽字号换算、箭头几何、提示词拼接。真正画图在
// renderAnnotationGuideDataURL 里，它要 document 和 Image，拿不到就抛错，
// 调用方退回纯文字提示。

import type { Annotation } from "../types/domain";

export type GuideDimensions = { w: number; h: number };

export type GuidePoint = { x: number; y: number };

export type AnnotationGuideMetrics = {
  strokeWidth: number;
  fontSize: number;
  arrowHead: number;
  // 文字描边宽度，浅底深底上都认得出。
  textOutline: number;
};

// 线宽和字号按短边缩放：4000px 的大图上也看得清，小图又不至于糊成一片。
const STROKE_DIVISOR = 200;
const FONT_DIVISOR = 40;
const ARROW_DIVISOR = 50;

const STROKE_RANGE = { min: 3, max: 24 } as const;
const FONT_RANGE = { min: 14, max: 72 } as const;
const ARROW_RANGE = { min: 12, max: 64 } as const;

const FALLBACK_COLOR = "#ff4d4d";
// 和界面同一套无衬线字体，缺字时退回系统默认。
const GUIDE_FONT_STACK = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function annotationGuideMetrics(dims: GuideDimensions): AnnotationGuideMetrics {
  const base = Math.max(1, Math.min(dims.w || 0, dims.h || 0));
  const strokeWidth = clamp(Math.round(base / STROKE_DIVISOR), STROKE_RANGE.min, STROKE_RANGE.max);
  return {
    strokeWidth,
    fontSize: clamp(Math.round(base / FONT_DIVISOR), FONT_RANGE.min, FONT_RANGE.max),
    arrowHead: clamp(Math.round(base / ARROW_DIVISOR), ARROW_RANGE.min, ARROW_RANGE.max),
    textOutline: Math.max(2, Math.round(strokeWidth * 0.75)),
  };
}

/** 箭头尖上那个实心三角，顺序是尖、一侧、另一侧。太短的箭头返回 null。 */
export function arrowHeadPolygon(
  from: GuidePoint,
  to: GuidePoint,
  head: number,
): [GuidePoint, GuidePoint, GuidePoint] | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < 1) return null;
  const angle = Math.atan2(dy, dx);
  const spread = Math.PI / 7;
  return [
    { x: to.x, y: to.y },
    { x: to.x - head * Math.cos(angle - spread), y: to.y - head * Math.sin(angle - spread) },
    { x: to.x - head * Math.cos(angle + spread), y: to.y - head * Math.sin(angle + spread) },
  ];
}

/** 文字标注里写的字，按画的顺序，空的不算。 */
export function annotationTextList(annotations: readonly Annotation[]): string[] {
  const out: string[] = [];
  for (const annotation of annotations ?? []) {
    if (annotation?.kind !== "text") continue;
    const text = (annotation.text ?? "").trim();
    if (text) out.push(text);
  }
  return out;
}

/** 这条标注在说明图上画得出来吗；一条都画不出来就不用生成说明图了。 */
export function isDrawableAnnotation(annotation: Annotation | null | undefined): boolean {
  if (!annotation) return false;
  if (annotation.kind === "rect") return !!annotation.width && !!annotation.height;
  if (annotation.kind === "arrow") {
    return Math.hypot(annotation.width ?? 0, annotation.height ?? 0) >= 1;
  }
  if (annotation.kind === "freehand") return (annotation.points?.length ?? 0) >= 4;
  if (annotation.kind === "text") return (annotation.text ?? "").trim().length > 0;
  return false;
}

export function countDrawableAnnotations(annotations: readonly Annotation[]): number {
  return (annotations ?? []).filter((annotation) => isDrawableAnnotation(annotation)).length;
}

// 中心点落在哪个区域，说法和原来一样粗，只作补充。
function describeRegion(cx: number, cy: number): string {
  const horizontal = cx < 0.34 ? "左" : cx > 0.66 ? "右" : "";
  const vertical = cy < 0.34 ? "上" : cy > 0.66 ? "下" : "";
  if (!horizontal && !vertical) return "中部";
  return `${horizontal}${vertical}部`;
}

/**
 * 矩形标注的粗略方位，去重后按画的顺序。拿不到图的尺寸就没法换算，返回空。
 * 说明图已经把位置画清楚了，这几句只是补充。
 */
export function annotationCoarsePositions(
  annotations: readonly Annotation[],
  dims: GuideDimensions | null,
): string[] {
  if (!dims || !dims.w || !dims.h) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const annotation of annotations ?? []) {
    if (annotation?.kind !== "rect") continue;
    if (!isDrawableAnnotation(annotation)) continue;
    const cx = (annotation.x + (annotation.width ?? 0) / 2) / dims.w;
    const cy = (annotation.y + (annotation.height ?? 0) / 2) / dims.h;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
    const region = describeRegion(cx, cy);
    if (seen.has(region)) continue;
    seen.add(region);
    out.push(region);
  }
  return out;
}

export const ANNOTATION_GUIDE_SENTENCE = "第 1 张是要修改的原图；第 2 张是同一张图加了标注的说明图，标注只用来指出要改的位置和要求。请按标注修改第 1 张图，最终输出里不要出现任何标注框、箭头、线条或标注文字。";

/** 发出去的提示词里关于说明图的那几句。 */
export function annotationGuidePromptBlock(
  annotations: readonly Annotation[],
  dims: GuideDimensions | null,
): string {
  const positions = annotationCoarsePositions(annotations, dims);
  const where = positions.length > 0 ? `标注区域大致在${positions.join("、")}。` : "";
  const lines = [`（${ANNOTATION_GUIDE_SENTENCE}${where}）`];
  const texts = annotationTextList(annotations);
  if (texts.length > 0) {
    lines.push(`标注里的文字：${texts.map((text) => `「${text}」`).join("")}`);
  }
  return lines.join("\n");
}

/** 把说明图的说明接在提示词后面。没有标注就原样返回。 */
export function applyAnnotationGuidePrompt(
  prompt: string,
  annotations: readonly Annotation[],
  dims: GuideDimensions | null,
): string {
  if (!annotations || annotations.length === 0) return prompt;
  const block = annotationGuidePromptBlock(annotations, dims);
  const base = (prompt ?? "").trimEnd();
  return base ? `${base}\n${block}` : block;
}

/** 输入框上方那句提示。 */
export function annotationGuideNotice(count: number): string {
  return `画布上的 ${count} 处标注会画成一张说明图，和原图一起发出`;
}

export function annotationGuideFileName(dims: GuideDimensions): string {
  return `标注说明-${Math.round(dims.w)}x${Math.round(dims.h)}.png`;
}

function loadImageElement(source: string): Promise<HTMLImageElement> {
  if (typeof Image === "undefined") return Promise.reject(new Error("当前环境不能解码图片"));
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("无法解码标注所在的原图"));
    image.src = source;
  });
}

function drawAnnotations(
  context: CanvasRenderingContext2D,
  annotations: readonly Annotation[],
  metrics: AnnotationGuideMetrics,
): void {
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const annotation of annotations ?? []) {
    if (!isDrawableAnnotation(annotation)) continue;
    const color = annotation.color || FALLBACK_COLOR;
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = metrics.strokeWidth;

    if (annotation.kind === "rect") {
      // 往左上拖出来的框 width/height 是负的，strokeRect 照样画对。
      context.strokeRect(annotation.x, annotation.y, annotation.width ?? 0, annotation.height ?? 0);
      continue;
    }

    if (annotation.kind === "arrow") {
      const to = { x: annotation.x + (annotation.width ?? 0), y: annotation.y + (annotation.height ?? 0) };
      const head = arrowHeadPolygon({ x: annotation.x, y: annotation.y }, to, metrics.arrowHead);
      if (!head) continue;
      context.beginPath();
      context.moveTo(annotation.x, annotation.y);
      context.lineTo(to.x, to.y);
      context.stroke();
      context.beginPath();
      context.moveTo(head[0].x, head[0].y);
      context.lineTo(head[1].x, head[1].y);
      context.lineTo(head[2].x, head[2].y);
      context.closePath();
      context.fill();
      continue;
    }

    if (annotation.kind === "freehand") {
      const points = annotation.points ?? [];
      context.beginPath();
      context.moveTo(points[0], points[1]);
      for (let index = 2; index + 1 < points.length; index += 2) {
        context.lineTo(points[index], points[index + 1]);
      }
      context.stroke();
      continue;
    }

    // 文字：先描一圈深色边再填色，压在任何底色上都读得出来。
    const text = (annotation.text ?? "").trim();
    context.font = `600 ${metrics.fontSize}px ${GUIDE_FONT_STACK}`;
    context.textBaseline = "top";
    context.lineWidth = metrics.textOutline;
    context.strokeStyle = "rgba(0, 0, 0, 0.85)";
    context.strokeText(text, annotation.x, annotation.y);
    context.fillStyle = color;
    context.fillText(text, annotation.x, annotation.y);
  }
}

/**
 * 原图 + 全部标注，画在原图分辨率上，返回 PNG data URL。
 * 读不到图、没有画布就抛错，调用方退回纯文字提示。
 */
export async function renderAnnotationGuideDataURL(input: {
  sourceURL: string;
  dimensions: GuideDimensions;
  annotations: readonly Annotation[];
}): Promise<string> {
  const { sourceURL, dimensions, annotations } = input;
  if (!sourceURL) throw new Error("没有可用的原图");
  const width = Math.round(dimensions?.w ?? 0);
  const height = Math.round(dimensions?.h ?? 0);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("原图尺寸无效");
  }
  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    throw new Error("当前环境没有画布");
  }
  const image = await loadImageElement(sourceURL);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建标注说明图画布");
  context.drawImage(image, 0, 0, width, height);
  drawAnnotations(context, annotations, annotationGuideMetrics({ w: width, h: height }));
  return canvas.toDataURL("image/png");
}
