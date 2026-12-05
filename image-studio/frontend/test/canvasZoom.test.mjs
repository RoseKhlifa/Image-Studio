import assert from "node:assert/strict";
import test from "node:test";

const {
  WHEEL_ZOOM_STEP,
  clampCanvasScale,
  macWheelZoomFactor,
  wheelZoomFactor,
  zoomCanvasViewAt,
} = await import("../src/components/canvas/canvasZoom.ts");

function close(actual, expected, epsilon = 1e-9) {
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} ≈ ${expected}`);
}

test("zooming keeps the image point under the cursor in place", () => {
  const view = { scale: 0.5, x: 100, y: 40 };
  const point = { x: 300, y: 240 };
  const next = zoomCanvasViewAt(view, point, 2);
  assert.equal(next.scale, 2);
  close((point.x - view.x) / view.scale, (point.x - next.x) / next.scale);
  close((point.y - view.y) / view.scale, (point.y - next.y) / next.scale);

  assert.equal(zoomCanvasViewAt(view, point, 100).scale, 8);
  assert.equal(zoomCanvasViewAt(view, point, 0).scale, 0.05);
  assert.equal(clampCanvasScale(1), 1);
});

test("a Windows wheel notch zooms one fixed step and a sideways scroll does nothing", () => {
  close(wheelZoomFactor({ deltaY: 100 }), 1 / WHEEL_ZOOM_STEP);
  close(wheelZoomFactor({ deltaY: -100 }), WHEEL_ZOOM_STEP);
  close(wheelZoomFactor({ deltaY: 3 }), 1 / WHEEL_ZOOM_STEP);
  assert.equal(wheelZoomFactor({ deltaY: 0 }), 1);
});

test("on a Mac the zoom follows the distance scrolled", () => {
  // One notch of a classic mouse wheel (40px in WebKit) is one step.
  close(macWheelZoomFactor({ deltaY: -40, deltaMode: 0 }), WHEEL_ZOOM_STEP);
  close(macWheelZoomFactor({ deltaY: 40, deltaMode: 0 }), 1 / WHEEL_ZOOM_STEP);
  close(macWheelZoomFactor({ deltaY: -1, deltaMode: 1 }), WHEEL_ZOOM_STEP);

  // A trackpad scroll arrives as many small events; together they zoom as
  // much as one notch over the same distance, each only a little.
  let scale = 1;
  for (let i = 0; i < 20; i += 1) scale *= macWheelZoomFactor({ deltaY: -2, deltaMode: 0 });
  close(scale, WHEEL_ZOOM_STEP);
  assert.ok(macWheelZoomFactor({ deltaY: -2 }) < 1.01);

  // Sideways swipes and broken events leave the zoom alone.
  assert.equal(macWheelZoomFactor({ deltaY: 0 }), 1);
  assert.equal(macWheelZoomFactor({ deltaY: Number.NaN }), 1);

  // A flick of an accelerated wheel is capped.
  close(macWheelZoomFactor({ deltaY: -4000 }), macWheelZoomFactor({ deltaY: -120 }));

  // A pinch reported as ctrl+wheel has small deltas, so it zooms faster per pixel.
  assert.ok(macWheelZoomFactor({ deltaY: -5, ctrlKey: true }) > macWheelZoomFactor({ deltaY: -5 }));
});
