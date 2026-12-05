// Canvas zoom maths shared by the wheel and pinch handlers.

export type CanvasView = { scale: number; x: number; y: number };

export const CANVAS_MIN_SCALE = 0.05;
export const CANVAS_MAX_SCALE = 8;

export function clampCanvasScale(scale: number): number {
  return Math.max(CANVAS_MIN_SCALE, Math.min(CANVAS_MAX_SCALE, scale));
}

// Zooms to `scale` while the image point under `point` (stage pixels) stays
// where it is.
export function zoomCanvasViewAt(view: CanvasView, point: { x: number; y: number }, scale: number): CanvasView {
  const next = clampCanvasScale(scale);
  const imageX = (point.x - view.x) / view.scale;
  const imageY = (point.y - view.y) / view.scale;
  return { scale: next, x: point.x - imageX * next, y: point.y - imageY * next };
}

// One step of a Windows mouse wheel.
export const WHEEL_ZOOM_STEP = 1.15;

// WebKit on macOS reports one notch of a classic mouse wheel as 40px, while
// trackpads and Magic Mice send a scroll as dozens of small events with
// momentum. Following the distance scrolled gives about one wheel step a
// notch and a smooth zoom on a trackpad, where a fixed step per event would
// race to the limits.
const MAC_PIXELS_PER_NOTCH = 40;
const MAC_PIXELS_PER_PAGE = 800;
// Fast flicks of an accelerated wheel arrive as a few very large events.
const MAC_MAX_PIXELS_PER_EVENT = 120;
const MAC_ZOOM_PER_PIXEL = Math.log(WHEEL_ZOOM_STEP) / MAC_PIXELS_PER_NOTCH;
// Browsers that report a pinch as a wheel event set ctrlKey and send small
// deltas, so it needs a stronger rate.
const PINCH_ZOOM_PER_PIXEL = 0.01;

export type WheelZoomInput = { deltaY: number; deltaMode?: number; ctrlKey?: boolean };

// The zoom factor for one wheel event on a Mac. A sideways scroll (deltaY 0)
// leaves the zoom alone.
export function macWheelZoomFactor(event: WheelZoomInput): number {
  const unit = event.deltaMode === 1 ? MAC_PIXELS_PER_NOTCH : event.deltaMode === 2 ? MAC_PIXELS_PER_PAGE : 1;
  const pixels = Number(event.deltaY) * unit;
  if (!Number.isFinite(pixels) || pixels === 0) return 1;
  const clamped = Math.max(-MAC_MAX_PIXELS_PER_EVENT, Math.min(MAC_MAX_PIXELS_PER_EVENT, pixels));
  return Math.exp(-clamped * (event.ctrlKey ? PINCH_ZOOM_PER_PIXEL : MAC_ZOOM_PER_PIXEL));
}

// The zoom factor for one wheel event on Windows: a fixed step per notch.
export function wheelZoomFactor(event: WheelZoomInput): number {
  const delta = Number(event.deltaY);
  if (!Number.isFinite(delta) || delta === 0) return 1;
  return delta > 0 ? 1 / WHEEL_ZOOM_STEP : WHEEL_ZOOM_STEP;
}
