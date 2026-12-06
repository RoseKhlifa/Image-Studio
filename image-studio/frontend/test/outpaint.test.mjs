import assert from "node:assert/strict";
import test from "node:test";

const outpaint = await import("../src/lib/outpaint.ts");

const GPT_IMAGE_2 = { apiMode: "responses", requestPolicy: "openai", imageModelID: "gpt-image-2" };
const GPT_IMAGE_1 = { apiMode: "responses", requestPolicy: "openai", imageModelID: "gpt-image-1" };

test("canvas size adds the insets on every side", () => {
  const canvas = outpaint.outpaintCanvasSize({ width: 800, height: 1200 }, { top: 10, right: 20, bottom: 30, left: 40 });
  assert.deepEqual(canvas, { width: 860, height: 1240 });
  assert.equal(outpaint.isOutpaintEmpty({ top: 0, right: 0, bottom: 0, left: 0 }), true);
  assert.equal(outpaint.isOutpaintEmpty({ top: 0, right: 1, bottom: 0, left: 0 }), false);
});

test("insets reject negatives and fractions", () => {
  assert.deepEqual(
    outpaint.normalizeOutpaintInsets({ top: -5, right: 10.4, bottom: Number.NaN, left: "12" }),
    { top: 0, right: 10, bottom: 0, left: 12 },
  );
  assert.deepEqual(outpaint.normalizeOutpaintInsets(null), { top: 0, right: 0, bottom: 0, left: 0 });
});

test("ratio presets resolve to numbers, free stays open", () => {
  const image = { width: 800, height: 1200 };
  assert.equal(outpaint.outpaintRatioValue("free", image), null);
  assert.equal(outpaint.outpaintRatioValue("source", image), 800 / 1200);
  assert.equal(outpaint.outpaintRatioValue("16:9", image), 16 / 9);
  assert.equal(outpaint.outpaintRatioValue("3:4", image), 0.75);
});

test("a ratio preset grows the smallest frame that still holds the image", () => {
  // 竖图改横图:高度不动,只加宽。
  const wide = outpaint.minimalCanvasForRatio({ width: 800, height: 1200 }, 16 / 9);
  assert.deepEqual(wide, { width: 2134, height: 1200 });
  // 横图改竖图:宽度不动,只加高。
  const tall = outpaint.minimalCanvasForRatio({ width: 1600, height: 900 }, 9 / 16);
  assert.deepEqual(tall, { width: 1600, height: 2845 });
  // 本来就是这个比例:不用扩。
  assert.deepEqual(outpaint.minimalCanvasForRatio({ width: 1024, height: 1024 }, 1), { width: 1024, height: 1024 });
});

test("growCanvasToRatio only ever grows", () => {
  assert.deepEqual(outpaint.growCanvasToRatio({ width: 1000, height: 1000 }, 2), { width: 2000, height: 1000 });
  assert.deepEqual(outpaint.growCanvasToRatio({ width: 1000, height: 1000 }, 0.5), { width: 1000, height: 2000 });
  assert.deepEqual(outpaint.growCanvasToRatio({ width: 1000, height: 500 }, 2), { width: 1000, height: 500 });
  assert.deepEqual(outpaint.growCanvasToRatio({ width: 1000, height: 500 }, null), { width: 1000, height: 500 });
});

test("anchors decide which side the new space goes to", () => {
  const image = { width: 800, height: 1200 };
  const canvas = { width: 1200, height: 1400 };
  assert.deepEqual(outpaint.insetsForCanvas(image, canvas, "center"), { top: 100, right: 200, bottom: 100, left: 200 });
  assert.deepEqual(outpaint.insetsForCanvas(image, canvas, "top"), { top: 0, right: 200, bottom: 200, left: 200 });
  assert.deepEqual(outpaint.insetsForCanvas(image, canvas, "bottom"), { top: 200, right: 200, bottom: 0, left: 200 });
  assert.deepEqual(outpaint.insetsForCanvas(image, canvas, "left"), { top: 100, right: 400, bottom: 100, left: 0 });
  assert.deepEqual(outpaint.insetsForCanvas(image, canvas, "right"), { top: 100, right: 0, bottom: 100, left: 400 });
});

test("a frame that was dragged keeps its own split when the canvas is re-fitted", () => {
  const image = { width: 800, height: 600 };
  // 之前只往右扩了 400:再长到 1600 宽时还是全加在右边。
  const kept = outpaint.insetsForCanvas(image, { width: 1600, height: 600 }, "center", { top: 0, right: 400, bottom: 0, left: 0 });
  assert.deepEqual(kept, { top: 0, right: 800, bottom: 0, left: 0 });
  // 没扩过的那条轴按锚点分。
  assert.deepEqual(kept.top + kept.bottom, 0);
});

test("dragging a handle only pushes outwards", () => {
  const image = { width: 800, height: 600 };
  const start = outpaint.emptyOutpaintInsets();
  assert.deepEqual(
    outpaint.resizeOutpaintInsets(image, start, "e", { dx: 120, dy: 0 }),
    { top: 0, right: 120, bottom: 0, left: 0 },
  );
  assert.deepEqual(
    outpaint.resizeOutpaintInsets(image, start, "w", { dx: -120, dy: 0 }),
    { top: 0, right: 0, bottom: 0, left: 120 },
  );
  assert.deepEqual(
    outpaint.resizeOutpaintInsets(image, start, "nw", { dx: -30, dy: -40 }),
    { top: 40, right: 0, bottom: 0, left: 30 },
  );
  // 往里拖不会让画框小于原图。
  assert.deepEqual(
    outpaint.resizeOutpaintInsets(image, { top: 0, right: 50, bottom: 0, left: 0 }, "e", { dx: -400, dy: 0 }),
    { top: 0, right: 0, bottom: 0, left: 0 },
  );
});

test("dragging past the size limits gets pulled back", () => {
  const image = { width: 1024, height: 1024 };
  const huge = outpaint.resizeOutpaintInsets(image, outpaint.emptyOutpaintInsets(), "e", { dx: 99999, dy: 0 });
  const canvas = outpaint.outpaintCanvasSize(image, huge);
  assert.ok(canvas.width <= outpaint.OUTPAINT_LIMITS.maxSide, `width ${canvas.width}`);
  assert.ok(canvas.width / canvas.height <= outpaint.OUTPAINT_LIMITS.maxAspectRatio + 0.01);
});

test("the frame clamp keeps the image inside and holds 3:1", () => {
  const image = { width: 1024, height: 1024 };
  const side = outpaint.clampOutpaintCanvas(image, { width: 99999, height: 1024 });
  assert.equal(side.clamped, true);
  assert.ok(side.canvas.width <= outpaint.OUTPAINT_LIMITS.maxSide);
  assert.ok(side.canvas.width / side.canvas.height <= 3.001);
  assert.ok(side.canvas.height >= 1024);

  const pixels = outpaint.clampOutpaintCanvas(image, { width: 6000, height: 6000 });
  assert.equal(pixels.clamped, true);
  assert.ok(pixels.canvas.width * pixels.canvas.height <= outpaint.OUTPAINT_LIMITS.maxPixels);

  const small = outpaint.clampOutpaintCanvas(image, { width: 512, height: 512 });
  assert.deepEqual(small.canvas, { width: 1024, height: 1024 });
});

test("an image longer than 3:1 is fixed by growing the short side", () => {
  const image = { width: 3000, height: 600 };
  const fitted = outpaint.clampOutpaintCanvas(image, { width: 3000, height: 600 });
  assert.ok(fitted.canvas.width >= 3000);
  assert.ok(fitted.canvas.width / fitted.canvas.height <= 3.001, `${fitted.canvas.width}x${fitted.canvas.height}`);
});

test("the plan lines the frame up with the size that will be requested", () => {
  const plan = outpaint.planOutpaint({
    image: { width: 800, height: 1200 },
    insets: outpaint.insetsForCanvas({ width: 800, height: 1200 }, outpaint.minimalCanvasForRatio({ width: 800, height: 1200 }, 16 / 9), "center"),
    anchor: "center",
    capability: GPT_IMAGE_2,
  });
  assert.ok(plan.request, "需要一个请求尺寸");
  const canvasRatio = plan.canvas.width / plan.canvas.height;
  const requestRatio = plan.request.width / plan.request.height;
  // 比例对不上就会被后端缩放拉伸,这里必须收敛到千分之几以内。
  assert.ok(Math.abs(canvasRatio - requestRatio) / requestRatio < 0.005, `${canvasRatio} vs ${requestRatio}`);
  assert.ok(plan.canvas.width >= 800 && plan.canvas.height >= 1200);
  assert.equal(plan.insets.top + plan.insets.bottom + 1200, plan.canvas.height);
  assert.equal(plan.insets.left + plan.insets.right + 800, plan.canvas.width);
});

test("every ratio preset ends up matching its request size", () => {
  const image = { width: 1024, height: 1536 };
  for (const preset of outpaint.OUTPAINT_RATIO_PRESETS) {
    if (preset.value === "free") continue;
    for (const capability of [GPT_IMAGE_2, GPT_IMAGE_1]) {
      const ratio = outpaint.outpaintRatioValue(preset.value, image);
      const canvas = outpaint.minimalCanvasForRatio(image, ratio);
      const plan = outpaint.planOutpaint({
        image,
        insets: outpaint.insetsForCanvas(image, canvas, "center"),
        anchor: "center",
        capability,
      });
      assert.ok(plan.request, `${preset.value} 需要请求尺寸`);
      const canvasRatio = plan.canvas.width / plan.canvas.height;
      const requestRatio = plan.request.width / plan.request.height;
      assert.ok(
        Math.abs(canvasRatio - requestRatio) / requestRatio < 0.01,
        `${preset.value} ${capability.imageModelID}: ${plan.canvas.width}x${plan.canvas.height} vs ${plan.request.width}x${plan.request.height}`,
      );
      assert.ok(plan.canvas.width >= image.width && plan.canvas.height >= image.height);
    }
  }
});

test("the plan picks the size tier closest to the frame", () => {
  const image = { width: 1024, height: 1024 };
  const small = outpaint.planOutpaint({
    image,
    insets: { top: 128, right: 128, bottom: 128, left: 128 },
    anchor: "center",
    capability: GPT_IMAGE_2,
  });
  assert.equal(small.resolution, "1k");
  const large = outpaint.planOutpaint({
    image: { width: 2560, height: 2560 },
    insets: { top: 400, right: 400, bottom: 400, left: 400 },
    anchor: "center",
    capability: GPT_IMAGE_2,
  });
  assert.equal(large.resolution, "4k");
  // 老模型只有 1K 一档。
  const legacy = outpaint.planOutpaint({
    image: { width: 2560, height: 2560 },
    insets: { top: 400, right: 400, bottom: 400, left: 400 },
    anchor: "center",
    capability: GPT_IMAGE_1,
  });
  assert.equal(legacy.resolution, "1k");
});

test("a ratio the model lacks lines up with the nearest one it has", () => {
  // gpt-image-1 只有 1:1、3:2、2:3：选 16:9 应该落到 3:2，不能退回正方形。
  const image = { width: 480, height: 480 };
  for (const [preset, expected] of [["16:9", "1536x1024"], ["9:16", "1024x1536"]]) {
    const ratio = outpaint.outpaintRatioValue(preset, image);
    const canvas = outpaint.minimalCanvasForRatio(image, ratio);
    const plan = outpaint.planOutpaint({
      image,
      insets: outpaint.insetsForCanvas(image, canvas, "center"),
      anchor: "center",
      capability: GPT_IMAGE_1,
    });
    assert.equal(plan.requestSize, expected, preset);
    const requestRatio = plan.request.width / plan.request.height;
    assert.ok(Math.abs(plan.canvas.width / plan.canvas.height - requestRatio) / requestRatio < 0.01, preset);
  }
});

test("an oversized frame is reported as clamped", () => {
  const plan = outpaint.planOutpaint({
    image: { width: 2048, height: 2048 },
    insets: { top: 4000, right: 4000, bottom: 4000, left: 4000 },
    anchor: "center",
    capability: GPT_IMAGE_2,
  });
  assert.equal(plan.clamped, true);
  assert.ok(plan.canvas.width <= outpaint.OUTPAINT_LIMITS.maxSide);
  assert.ok(plan.canvas.width * plan.canvas.height <= outpaint.OUTPAINT_LIMITS.maxPixels);
});

test("handles are picked up at the corners and the edges", () => {
  const frame = outpaint.outpaintFrameRect({ width: 800, height: 600 }, { top: 100, right: 100, bottom: 100, left: 100 });
  assert.deepEqual(frame, { x: -100, y: -100, width: 1000, height: 800 });
  assert.equal(outpaint.outpaintHandleAtPoint({ x: -100, y: -100 }, frame, 8), "nw");
  assert.equal(outpaint.outpaintHandleAtPoint({ x: 900, y: 700 }, frame, 8), "se");
  assert.equal(outpaint.outpaintHandleAtPoint({ x: 400, y: -98 }, frame, 8), "n");
  assert.equal(outpaint.outpaintHandleAtPoint({ x: 900, y: 300 }, frame, 8), "e");
  assert.equal(outpaint.outpaintHandleAtPoint({ x: 400, y: 300 }, frame, 8), null);
  assert.equal(outpaint.outpaintHandlePoints(frame).length, 8);
});

test("feather stays a thin band and the upscale factor is reported", () => {
  assert.equal(outpaint.outpaintFeatherWidth({ width: 512, height: 512 }), 4);
  assert.equal(outpaint.outpaintFeatherWidth({ width: 2048, height: 1024 }), 8);
  assert.equal(outpaint.outpaintFeatherWidth({ width: 4096, height: 4096 }), 16);
  assert.equal(outpaint.outpaintUpscaleFactor({ width: 2048, height: 1024 }, { width: 1024, height: 512 }), 2);
  assert.equal(outpaint.outpaintUpscaleFactor({ width: 1024, height: 1024 }, null), 1);
});

test("readouts are formatted for the options bar", () => {
  assert.equal(outpaint.formatOutpaintSize({ width: 2736, height: 1536 }), "2736×1536");
  assert.equal(outpaint.formatOutpaintRatio({ width: 1920, height: 1080 }), "16:9");
  assert.equal(outpaint.formatOutpaintRatio({ width: 1024, height: 1024 }), "1:1");
  assert.equal(outpaint.formatOutpaintRatio({ width: 1457, height: 1088 }), "1.34");
  // 对齐取整差零点几像素的，照样读成整比例。
  assert.equal(outpaint.formatOutpaintRatio({ width: 854, height: 569 }), "3:2");
  assert.equal(outpaint.formatOutpaintRatio({ width: 569, height: 854 }), "2:3");
  assert.equal(outpaint.formatOutpaintRatio({ width: 1000, height: 700 }), "10:7");
});

test("the default prompt mentions no frame and no seam", () => {
  assert.match(outpaint.OUTPAINT_DEFAULT_PROMPT, /扩展/);
  assert.match(outpaint.OUTPAINT_DEFAULT_PROMPT, /边框/);
});
