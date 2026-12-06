import {
  availableResolutionPresets,
  buildReferenceResolutionSizeSelection,
  parseSizeValue,
} from "../components/panel/sizeCapabilities.ts";
import type { APIMode, CustomAspectRatio, RequestPolicy, SizeValue } from "../types/domain";

// 扩图:把原图放进一个更大的画框,新增的边交给上游续画,原图部分提交后由后端
// 按蒙版贴回。这个文件放画框几何(拖边、比例、锚点、尺寸上限)和两张图的生成
// (扩好的底图、蒙版),不碰 store。

export type OutpaintSize = { width: number; height: number };
// 四边各自往外扩出来的像素数。原图始终按 1:1 放在画框里。
export type OutpaintInsets = { top: number; right: number; bottom: number; left: number };
export type OutpaintAnchor = "center" | "top" | "bottom" | "left" | "right";
export type OutpaintRatioPreset = "free" | "source" | "1:1" | "3:4" | "4:3" | "9:16" | "16:9" | "2:3" | "3:2";
export type OutpaintHandle = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

export type OutpaintRect = { x: number; y: number; width: number; height: number };

export type OutpaintLimits = {
  maxSide: number;
  maxPixels: number;
  maxAspectRatio: number;
};

// sizeCapabilities 里的输入形状(那边没导出这个类型)。
export type OutpaintCapability = {
  apiMode: APIMode;
  requestPolicy: RequestPolicy;
  imageModelID?: string;
};

export const OUTPAINT_RATIO_PRESETS: ReadonlyArray<{ value: OutpaintRatioPreset; label: string; tip: string }> = [
  { value: "free", label: "自由", tip: "自由|拖画框的边和角" },
  { value: "source", label: "原比例", tip: "原比例|等比放大画框" },
  { value: "1:1", label: "1:1", tip: "1:1|方图" },
  { value: "3:4", label: "3:4", tip: "3:4|竖图" },
  { value: "4:3", label: "4:3", tip: "4:3|横图" },
  { value: "9:16", label: "9:16", tip: "9:16|竖屏" },
  { value: "16:9", label: "16:9", tip: "16:9|横屏" },
  { value: "2:3", label: "2:3", tip: "2:3|竖图" },
  { value: "3:2", label: "3:2", tip: "3:2|横图" },
];

export const OUTPAINT_ANCHORS: ReadonlyArray<{ value: OutpaintAnchor; label: string; tip: string }> = [
  { value: "center", label: "居中", tip: "居中|四边一样多" },
  { value: "top", label: "靠上", tip: "靠上|只往下扩" },
  { value: "bottom", label: "靠下", tip: "靠下|只往上扩" },
  { value: "left", label: "靠左", tip: "靠左|只往右扩" },
  { value: "right", label: "靠右", tip: "靠右|只往左扩" },
];

// 画框上限。长边和总像素是本地这张底图的上限(太大会拖慢导入和后端合成);
// 长宽比必须守在 3:1 以内 —— 请求尺寸会被上游规则压回 3:1,画框比例超了就会
// 被拉伸。
export const OUTPAINT_LIMITS: OutpaintLimits = {
  maxSide: 6144,
  maxPixels: 24_000_000,
  maxAspectRatio: 3,
};

export const OUTPAINT_DEFAULT_PROMPT = "向外扩展画面，自然延续原图的场景、光线和风格，不要出现边框和拼接痕迹";

export const OUTPAINT_HANDLE_CURSORS: Record<OutpaintHandle, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
};

export function emptyOutpaintInsets(): OutpaintInsets {
  return { top: 0, right: 0, bottom: 0, left: 0 };
}

export function normalizeOutpaintInsets(insets: Partial<OutpaintInsets> | null | undefined): OutpaintInsets {
  const side = (value: unknown) => {
    const rounded = Math.round(Number(value));
    return Number.isFinite(rounded) && rounded > 0 ? rounded : 0;
  };
  return {
    top: side(insets?.top),
    right: side(insets?.right),
    bottom: side(insets?.bottom),
    left: side(insets?.left),
  };
}

export function normalizeOutpaintSize(size: Partial<OutpaintSize> | null | undefined): OutpaintSize {
  const side = (value: unknown) => {
    const rounded = Math.round(Number(value));
    return Number.isFinite(rounded) && rounded > 0 ? rounded : 0;
  };
  return { width: side(size?.width), height: side(size?.height) };
}

export function outpaintCanvasSize(image: OutpaintSize, insets: OutpaintInsets): OutpaintSize {
  return {
    width: image.width + insets.left + insets.right,
    height: image.height + insets.top + insets.bottom,
  };
}

export function isOutpaintEmpty(insets: OutpaintInsets): boolean {
  return insets.top + insets.right + insets.bottom + insets.left <= 0;
}

export function outpaintRatioValue(preset: OutpaintRatioPreset, image: OutpaintSize): number | null {
  if (preset === "free") return null;
  if (preset === "source") return image.height > 0 ? image.width / image.height : null;
  const [left, right] = preset.split(":").map(Number);
  return left > 0 && right > 0 ? left / right : null;
}

// 原图在画框里的位置(画框坐标系,左上角是 0,0)。
export function outpaintImageRect(image: OutpaintSize, insets: OutpaintInsets): OutpaintRect {
  return { x: insets.left, y: insets.top, width: image.width, height: image.height };
}

// 画框在原图坐标系里的位置:原图左上角是 0,0,画框往外是负数。画布层按这个画。
export function outpaintFrameRect(image: OutpaintSize, insets: OutpaintInsets): OutpaintRect {
  const canvas = outpaintCanvasSize(image, insets);
  return { x: -insets.left, y: -insets.top, width: canvas.width, height: canvas.height };
}

// 装得下原图的最小画框。选比例预设时从原图重算,扩出来的边最少。
export function minimalCanvasForRatio(image: OutpaintSize, ratio: number | null): OutpaintSize {
  if (!ratio || !(ratio > 0) || image.width <= 0 || image.height <= 0) return { ...image };
  if (image.width / image.height > ratio) {
    return { width: image.width, height: Math.max(image.height, Math.ceil(image.width / ratio)) };
  }
  return { width: Math.max(image.width, Math.ceil(image.height * ratio)), height: image.height };
}

// 只往外长:画框比例不对时把短的那条边补够,不动已经够长的那条。
export function growCanvasToRatio(canvas: OutpaintSize, ratio: number | null): OutpaintSize {
  if (!ratio || !(ratio > 0) || canvas.width <= 0 || canvas.height <= 0) return { ...canvas };
  const current = canvas.width / canvas.height;
  if (Math.abs(current - ratio) <= 1e-6) return { ...canvas };
  if (current < ratio) {
    return { width: Math.max(canvas.width, Math.round(canvas.height * ratio)), height: canvas.height };
  }
  return { width: canvas.width, height: Math.max(canvas.height, Math.round(canvas.width / ratio)) };
}

// 画框尺寸收进上限:先收长宽比,再收长边和总像素,但永远不小于原图。
export function clampOutpaintCanvas(
  image: OutpaintSize,
  canvas: OutpaintSize,
  limits: OutpaintLimits = OUTPAINT_LIMITS,
): { canvas: OutpaintSize; clamped: boolean } {
  const minWidth = Math.max(1, Math.round(image.width));
  const minHeight = Math.max(1, Math.round(image.height));
  const wanted = {
    width: Math.max(minWidth, Math.round(canvas.width)),
    height: Math.max(minHeight, Math.round(canvas.height)),
  };
  let { width, height } = wanted;

  if (limits.maxAspectRatio > 0) {
    if (width / height > limits.maxAspectRatio) {
      width = Math.max(minWidth, Math.floor(height * limits.maxAspectRatio));
      if (width / height > limits.maxAspectRatio) height = Math.ceil(width / limits.maxAspectRatio);
    } else if (height / width > limits.maxAspectRatio) {
      height = Math.max(minHeight, Math.floor(width * limits.maxAspectRatio));
      if (height / width > limits.maxAspectRatio) width = Math.ceil(height / limits.maxAspectRatio);
    }
  }

  for (let round = 0; round < 8; round += 1) {
    const sideScale = limits.maxSide > 0 ? Math.min(1, limits.maxSide / Math.max(width, height)) : 1;
    const pixelScale = limits.maxPixels > 0 ? Math.min(1, Math.sqrt(limits.maxPixels / (width * height))) : 1;
    const scale = Math.min(sideScale, pixelScale);
    if (scale >= 1) break;
    const next = {
      width: Math.max(minWidth, Math.floor(width * scale)),
      height: Math.max(minHeight, Math.floor(height * scale)),
    };
    if (next.width === width && next.height === height) break;
    width = next.width;
    height = next.height;
  }

  return {
    canvas: { width, height },
    clamped: width !== wanted.width || height !== wanted.height,
  };
}

// 把画框多出来的空间分到四边。给了 previous 就按它原来的左右 / 上下比例分
// (拖过边之后不会被重新居中),某条轴上原来没扩过才按锚点分。
export function insetsForCanvas(
  image: OutpaintSize,
  canvas: OutpaintSize,
  anchor: OutpaintAnchor,
  previous?: OutpaintInsets | null,
): OutpaintInsets {
  const extraWidth = Math.max(0, Math.round(canvas.width) - image.width);
  const extraHeight = Math.max(0, Math.round(canvas.height) - image.height);
  const [left, right] = spreadAxis(
    extraWidth,
    anchor === "left" ? "start" : anchor === "right" ? "end" : "center",
    previous ? previous.left : 0,
    previous ? previous.right : 0,
  );
  const [top, bottom] = spreadAxis(
    extraHeight,
    anchor === "top" ? "start" : anchor === "bottom" ? "end" : "center",
    previous ? previous.top : 0,
    previous ? previous.bottom : 0,
  );
  return { top, right, bottom, left };
}

function spreadAxis(
  extra: number,
  mode: "start" | "end" | "center",
  previousStart: number,
  previousEnd: number,
): [number, number] {
  if (extra <= 0) return [0, 0];
  const previousTotal = previousStart + previousEnd;
  if (previousTotal > 0) {
    const start = Math.min(extra, Math.max(0, Math.round((previousStart / previousTotal) * extra)));
    return [start, extra - start];
  }
  if (mode === "start") return [0, extra];
  if (mode === "end") return [extra, 0];
  const start = Math.floor(extra / 2);
  return [start, extra - start];
}

// 拖一条边或一个角。delta 是原图坐标系里的位移,只能往外,收不回原图里面。
export function resizeOutpaintInsets(
  image: OutpaintSize,
  insets: OutpaintInsets,
  handle: OutpaintHandle,
  delta: { dx: number; dy: number },
  limits: OutpaintLimits = OUTPAINT_LIMITS,
): OutpaintInsets {
  const dx = Number.isFinite(delta.dx) ? delta.dx : 0;
  const dy = Number.isFinite(delta.dy) ? delta.dy : 0;
  const next = { ...insets };
  if (handle.includes("w")) next.left = Math.max(0, Math.round(insets.left - dx));
  if (handle.includes("e")) next.right = Math.max(0, Math.round(insets.right + dx));
  if (handle.includes("n")) next.top = Math.max(0, Math.round(insets.top - dy));
  if (handle.includes("s")) next.bottom = Math.max(0, Math.round(insets.bottom + dy));
  const fitted = clampOutpaintCanvas(image, outpaintCanvasSize(image, next), limits);
  if (!fitted.clamped) return next;
  return insetsForCanvas(image, fitted.canvas, "center", next);
}

export function outpaintHandlePoints(frame: OutpaintRect): Array<{ handle: OutpaintHandle; x: number; y: number }> {
  const midX = frame.x + frame.width / 2;
  const midY = frame.y + frame.height / 2;
  const right = frame.x + frame.width;
  const bottom = frame.y + frame.height;
  return [
    { handle: "nw", x: frame.x, y: frame.y },
    { handle: "n", x: midX, y: frame.y },
    { handle: "ne", x: right, y: frame.y },
    { handle: "e", x: right, y: midY },
    { handle: "se", x: right, y: bottom },
    { handle: "s", x: midX, y: bottom },
    { handle: "sw", x: frame.x, y: bottom },
    { handle: "w", x: frame.x, y: midY },
  ];
}

// 命中测试:先认四个角,再认四条边。tolerance 由调用方按当前缩放换算。
export function outpaintHandleAtPoint(
  point: { x: number; y: number },
  frame: OutpaintRect,
  tolerance: number,
): OutpaintHandle | null {
  const slack = Math.max(1, tolerance);
  for (const spot of outpaintHandlePoints(frame)) {
    if (spot.handle.length !== 2) continue;
    if (Math.abs(point.x - spot.x) <= slack && Math.abs(point.y - spot.y) <= slack) return spot.handle;
  }
  const right = frame.x + frame.width;
  const bottom = frame.y + frame.height;
  const insideX = point.x >= frame.x - slack && point.x <= right + slack;
  const insideY = point.y >= frame.y - slack && point.y <= bottom + slack;
  if (insideX && Math.abs(point.y - frame.y) <= slack) return "n";
  if (insideX && Math.abs(point.y - bottom) <= slack) return "s";
  if (insideY && Math.abs(point.x - frame.x) <= slack) return "w";
  if (insideY && Math.abs(point.x - right) <= slack) return "e";
  return null;
}

// 接缝处往原图里留的过渡带宽度。后端按蒙版的 alpha 混合,这几像素是原图和
// 生成结果的渐变,再往里就是原封不动的原图像素。
export function outpaintFeatherWidth(canvas: OutpaintSize): number {
  const shortSide = Math.min(canvas.width, canvas.height);
  if (!Number.isFinite(shortSide) || shortSide <= 0) return 4;
  return Math.min(16, Math.max(4, Math.round(shortSide / 128)));
}

export function formatOutpaintSize(size: OutpaintSize): string {
  return `${Math.round(size.width)}×${Math.round(size.height)}`;
}

export function formatOutpaintRatio(size: OutpaintSize): string {
  if (!(size.width > 0) || !(size.height > 0)) return "";
  const value = size.width / size.height;
  // 画框按出图比例对齐时要取整，854×569 这种差零点几像素的也该读成 3:2。
  for (let right = 1; right <= 40; right += 1) {
    const left = Math.round(value * right);
    if (left >= 1 && left <= 40 && Math.abs(left / right - value) / value < 0.003) return `${left}:${right}`;
  }
  return value.toFixed(2);
}

// 出图尺寸比画框小多少倍。后端会把生成结果放大到画框尺寸再贴回,倍数大了
// 新增区域就发虚,提示用户换高一档的尺寸。
export function outpaintUpscaleFactor(canvas: OutpaintSize, request: OutpaintSize | null): number {
  if (!request || request.width <= 0 || request.height <= 0) return 1;
  return Math.max(canvas.width / request.width, canvas.height / request.height);
}

export type OutpaintPlan = {
  insets: OutpaintInsets;
  canvas: OutpaintSize;
  // 提交时真正请求的尺寸,以及它对应的「按源图比例 + X」档位。
  requestSize: SizeValue | null;
  request: OutpaintSize | null;
  resolution: "256" | "512" | "1k" | "2k" | "4k";
  // 画框被尺寸上限收过。
  clamped: boolean;
};

// 挑一个最接近画框像素量的尺寸档位:新增区域按原始分辨率出图最清楚。
export function pickOutpaintResolution(
  canvas: OutpaintSize,
  capability: OutpaintCapability,
  customRatios: CustomAspectRatio[] = [],
): OutpaintPlan["resolution"] {
  const candidates = availableResolutionPresets(capability)
    .filter((value): value is OutpaintPlan["resolution"] => value !== "auto");
  if (candidates.length === 0) return "1k";
  const wantedArea = Math.max(1, canvas.width * canvas.height);
  let best = candidates[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const request = requestSizeForCanvas(canvas, candidate, capability, customRatios);
    const area = request ? request.width * request.height : 0;
    const distance = area > 0 ? Math.abs(Math.log(area / wantedArea)) : Number.POSITIVE_INFINITY;
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

export function requestSizeForCanvas(
  canvas: OutpaintSize,
  resolution: OutpaintPlan["resolution"],
  capability: OutpaintCapability,
  customRatios: CustomAspectRatio[] = [],
): (OutpaintSize & { value: SizeValue }) | null {
  const value = buildReferenceResolutionSizeSelection(
    resolution,
    { width: canvas.width, height: canvas.height },
    capability,
    customRatios,
  );
  const parsed = parseSizeValue(value);
  return parsed ? { ...parsed, value } : null;
}

// 画框和出图尺寸的比例必须一致:后端会把生成结果缩放到底图尺寸,比例不一致
// 就会被拉伸。所以先算这次会请求的尺寸,再把画框对到它的比例上,算出来的尺寸
// 又可能换档,所以来回收敛几轮。
export function planOutpaint(input: {
  image: OutpaintSize;
  insets: OutpaintInsets;
  anchor: OutpaintAnchor;
  capability: OutpaintCapability;
  customRatios?: CustomAspectRatio[];
  resolution?: OutpaintPlan["resolution"] | null;
  limits?: OutpaintLimits;
}): OutpaintPlan {
  const image = normalizeOutpaintSize(input.image);
  const insets = normalizeOutpaintInsets(input.insets);
  const limits = input.limits ?? OUTPAINT_LIMITS;
  const customRatios = input.customRatios ?? [];
  const first = clampOutpaintCanvas(image, outpaintCanvasSize(image, insets), limits);
  let canvas = first.canvas;
  let clamped = first.clamped;
  const resolution = input.resolution ?? pickOutpaintResolution(canvas, input.capability, customRatios);
  let request = requestSizeForCanvas(canvas, resolution, input.capability, customRatios);

  for (let round = 0; round < 3; round += 1) {
    if (!request) break;
    const aligned = clampOutpaintCanvas(image, growCanvasToRatio(canvas, request.width / request.height), limits);
    clamped = clamped || aligned.clamped;
    if (aligned.canvas.width === canvas.width && aligned.canvas.height === canvas.height) break;
    canvas = aligned.canvas;
    request = requestSizeForCanvas(canvas, resolution, input.capability, customRatios);
  }

  return {
    insets: insetsForCanvas(image, canvas, input.anchor, insets),
    canvas,
    requestSize: request ? request.value : null,
    request: request ? { width: request.width, height: request.height } : null,
    resolution,
    clamped,
  };
}

// ---------- 两张图:扩好的底图和蒙版 ----------

export type OutpaintRender = {
  dataURL: string;
  image: OutpaintSize;
  canvas: OutpaintSize;
  offset: { x: number; y: number };
};

// 新增区域的填充:先把原图四边的像素一直拉到画框边上,再整张缩小放大一遍糊
// 开。模型看到的是顺着原图延伸出去的颜色和明暗,比透明或纯色更容易接着画,
// 也不会在接缝处逼出一条边框。这块像素不进最终结果 —— 后端按蒙版合成时,
// 蒙版外用生成结果,蒙版内用原图。
export async function renderOutpaintBaseImage(source: string, insets: OutpaintInsets): Promise<OutpaintRender> {
  const bounds = normalizeOutpaintInsets(insets);
  const element = await loadOutpaintImage(source);
  const image = { width: element.naturalWidth, height: element.naturalHeight };
  if (image.width <= 0 || image.height <= 0) throw new Error("无法读取原图尺寸");
  const canvas = outpaintCanvasSize(image, bounds);

  const spread = makeOutpaintCanvas(canvas);
  drawEdgeClamp(requireOutpaintContext(spread), element, image, bounds, canvas);
  const softened = softenOutpaintCanvas(spread, canvas);

  const result = makeOutpaintCanvas(canvas);
  const context = requireOutpaintContext(result);
  context.drawImage(softened, 0, 0);
  // 原图按 1:1 贴回去,模型看到的原图部分始终是清晰的。
  context.drawImage(element, bounds.left, bounds.top, image.width, image.height);
  return {
    dataURL: result.toDataURL("image/png"),
    image,
    canvas,
    offset: { x: bounds.left, y: bounds.top },
  };
}

// 蒙版沿用现有约定:不透明 = 保留原图,透明 = 让模型改。新增区域整块挖空,
// 接缝处往原图里留一条 alpha 渐变带。
export function renderOutpaintMaskDataURL(input: {
  canvas: OutpaintSize;
  image: OutpaintSize;
  offset: { x: number; y: number };
  feather?: number;
}): string {
  const { canvas, image, offset } = input;
  const feather = Math.max(0, Math.round(input.feather ?? 0));
  const element = makeOutpaintCanvas(canvas);
  const context = requireOutpaintContext(element);
  context.fillStyle = "#000";
  context.fillRect(0, 0, canvas.width, canvas.height);

  context.globalCompositeOperation = "destination-out";
  context.fillStyle = "#000";
  const right = offset.x + image.width;
  const bottom = offset.y + image.height;
  fillOutpaintRect(context, 0, 0, canvas.width, offset.y);
  fillOutpaintRect(context, 0, bottom, canvas.width, canvas.height - bottom);
  fillOutpaintRect(context, 0, offset.y, offset.x, image.height);
  fillOutpaintRect(context, right, offset.y, canvas.width - right, image.height);

  if (feather > 0) {
    const band = Math.min(feather, Math.floor(Math.min(image.width, image.height) / 4));
    if (band > 0) {
      if (offset.y > 0) {
        fillOutpaintRamp(context, { x: offset.x, y: offset.y, width: image.width, height: band }, "y", false);
      }
      if (canvas.height - bottom > 0) {
        fillOutpaintRamp(context, { x: offset.x, y: bottom - band, width: image.width, height: band }, "y", true);
      }
      if (offset.x > 0) {
        fillOutpaintRamp(context, { x: offset.x, y: offset.y, width: band, height: image.height }, "x", false);
      }
      if (canvas.width - right > 0) {
        fillOutpaintRamp(context, { x: right - band, y: offset.y, width: band, height: image.height }, "x", true);
      }
    }
  }
  context.globalCompositeOperation = "source-over";
  return element.toDataURL("image/png");
}

function fillOutpaintRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number) {
  if (width <= 0 || height <= 0) return;
  context.fillRect(x, y, width, height);
}

// destination-out + alpha 渐变 = 越靠接缝越能改,越往原图里越保留。
function fillOutpaintRamp(
  context: CanvasRenderingContext2D,
  rect: OutpaintRect,
  axis: "x" | "y",
  reverse: boolean,
) {
  if (rect.width <= 0 || rect.height <= 0) return;
  const from = axis === "x"
    ? { x: reverse ? rect.x + rect.width : rect.x, y: rect.y }
    : { x: rect.x, y: reverse ? rect.y + rect.height : rect.y };
  const to = axis === "x"
    ? { x: reverse ? rect.x : rect.x + rect.width, y: rect.y }
    : { x: rect.x, y: reverse ? rect.y : rect.y + rect.height };
  const gradient = context.createLinearGradient(from.x, from.y, to.x, to.y);
  gradient.addColorStop(0, "rgba(0,0,0,1)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  const previous = context.fillStyle;
  context.fillStyle = gradient;
  context.fillRect(rect.x, rect.y, rect.width, rect.height);
  context.fillStyle = previous;
}

function drawEdgeClamp(
  context: CanvasRenderingContext2D,
  element: HTMLImageElement,
  image: OutpaintSize,
  insets: OutpaintInsets,
  canvas: OutpaintSize,
) {
  const right = insets.left + image.width;
  const bottom = insets.top + image.height;
  const edgeRight = Math.max(0, canvas.width - right);
  const edgeBottom = Math.max(0, canvas.height - bottom);
  const strip = 1;
  // 四条边:取 1 像素的边缘条拉满。
  drawSlice(context, element, 0, 0, strip, image.height, 0, insets.top, insets.left, image.height);
  drawSlice(context, element, image.width - strip, 0, strip, image.height, right, insets.top, edgeRight, image.height);
  drawSlice(context, element, 0, 0, image.width, strip, insets.left, 0, image.width, insets.top);
  drawSlice(context, element, 0, image.height - strip, image.width, strip, insets.left, bottom, image.width, edgeBottom);
  // 四个角:取角上的 1 像素。
  drawSlice(context, element, 0, 0, strip, strip, 0, 0, insets.left, insets.top);
  drawSlice(context, element, image.width - strip, 0, strip, strip, right, 0, edgeRight, insets.top);
  drawSlice(context, element, 0, image.height - strip, strip, strip, 0, bottom, insets.left, edgeBottom);
  drawSlice(context, element, image.width - strip, image.height - strip, strip, strip, right, bottom, edgeRight, edgeBottom);
  context.drawImage(element, insets.left, insets.top, image.width, image.height);
}

function drawSlice(
  context: CanvasRenderingContext2D,
  element: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return;
  context.drawImage(element, sx, sy, sw, sh, dx, dy, dw, dh);
}

// 缩小再放大,把拉出来的边缘条糊成柔和的过渡。不用 ctx.filter:macOS 的
// WebView 不一定支持,缩放这条路到处都能跑。
function softenOutpaintCanvas(source: HTMLCanvasElement, canvas: OutpaintSize): HTMLCanvasElement {
  const smallWidth = Math.max(2, Math.round(canvas.width / 24));
  const smallHeight = Math.max(2, Math.round(canvas.height / 24));
  const small = makeOutpaintCanvas({ width: smallWidth, height: smallHeight });
  const smallContext = requireOutpaintContext(small);
  smallContext.imageSmoothingEnabled = true;
  smallContext.imageSmoothingQuality = "high";
  smallContext.drawImage(source, 0, 0, smallWidth, smallHeight);

  const soft = makeOutpaintCanvas(canvas);
  const softContext = requireOutpaintContext(soft);
  softContext.imageSmoothingEnabled = true;
  softContext.imageSmoothingQuality = "high";
  softContext.drawImage(small, 0, 0, canvas.width, canvas.height);
  return soft;
}

function makeOutpaintCanvas(size: OutpaintSize): HTMLCanvasElement {
  const width = Math.round(size.width);
  const height = Math.round(size.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("扩图画布尺寸无效");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function requireOutpaintContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d", { willReadFrequently: false });
  if (!context) throw new Error("无法创建扩图画布");
  return context;
}

function loadOutpaintImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error("无法解码原图"));
    element.src = source;
  });
}
