import assert from "node:assert/strict";
import test from "node:test";

const guide = await import("../src/lib/annotationGuide.ts");

test("stroke width and font size scale with the image and stay in range", () => {
  // 小图：撑到下限，线太细了在缩略图上就看不见。
  const small = guide.annotationGuideMetrics({ w: 200, h: 200 });
  assert.equal(small.strokeWidth, 3);
  assert.equal(small.fontSize, 14);

  // 1024 的常见尺寸：线宽 5、字号 26，和画布上 3px/20px 的手感接近。
  const normal = guide.annotationGuideMetrics({ w: 1024, h: 1024 });
  assert.equal(normal.strokeWidth, 5);
  assert.equal(normal.fontSize, 26);

  // 大图按短边算，不会因为很宽就把线画粗。
  const wide = guide.annotationGuideMetrics({ w: 4096, h: 1024 });
  assert.deepEqual(
    [wide.strokeWidth, wide.fontSize],
    [normal.strokeWidth, normal.fontSize],
  );

  // 超大图撑到上限，不会粗到盖住画面。
  const huge = guide.annotationGuideMetrics({ w: 8000, h: 8000 });
  assert.equal(huge.strokeWidth, 24);
  assert.equal(huge.fontSize, 72);
  // 文字描边总比线细一点，但至少 2px。
  assert.ok(huge.textOutline < huge.strokeWidth && huge.textOutline >= 2);
});

test("the arrow head sits on the tip and spreads back along the shaft", () => {
  const head = guide.arrowHeadPolygon({ x: 0, y: 0 }, { x: 100, y: 0 }, 20);
  assert.ok(head);
  // 第一个点就是箭尖。
  assert.deepEqual(head[0], { x: 100, y: 0 });
  // 两个尾点在箭尖后面，上下对称。
  assert.ok(head[1].x < 100 && head[2].x < 100);
  assert.ok(Math.abs(head[1].y + head[2].y) < 1e-9);
  assert.ok(head[1].y !== 0);
  // 头的长度就是给的那个尺寸。
  assert.ok(Math.abs(Math.hypot(head[1].x - 100, head[1].y - 0) - 20) < 1e-9);

  // 斜着拖的箭头，箭尖还是终点。
  const diagonal = guide.arrowHeadPolygon({ x: 10, y: 10 }, { x: 60, y: 60 }, 16);
  assert.deepEqual(diagonal[0], { x: 60, y: 60 });

  // 原地点一下不算箭头。
  assert.equal(guide.arrowHeadPolygon({ x: 5, y: 5 }, { x: 5, y: 5 }, 20), null);
});

test("only annotations that can actually be drawn are counted", () => {
  const annotations = [
    { id: "1", kind: "rect", x: 0, y: 0, width: 10, height: 10, color: "#f00" },
    // 没拖开的框、没拖开的箭头、空文字、点数不够的画笔都画不出来。
    { id: "2", kind: "rect", x: 0, y: 0, width: 0, height: 10, color: "#f00" },
    { id: "3", kind: "arrow", x: 0, y: 0, width: 0, height: 0, color: "#f00" },
    { id: "4", kind: "text", x: 0, y: 0, text: "   ", color: "#f00" },
    { id: "5", kind: "freehand", points: [1, 2], color: "#f00" },
    { id: "6", kind: "arrow", x: 0, y: 0, width: 30, height: 40, color: "#f00" },
    { id: "7", kind: "text", x: 0, y: 0, text: "换成红色", color: "#f00" },
    { id: "8", kind: "freehand", points: [1, 2, 3, 4], color: "#f00" },
  ];
  assert.equal(guide.countDrawableAnnotations(annotations), 4);
  assert.equal(guide.countDrawableAnnotations([]), 0);
});

test("text annotations are listed in the order they were drawn", () => {
  const annotations = [
    { id: "1", kind: "rect", x: 0, y: 0, width: 10, height: 10, color: "#f00" },
    { id: "2", kind: "text", x: 0, y: 0, text: " 换成夜景 ", color: "#f00" },
    { id: "3", kind: "text", x: 0, y: 0, text: "", color: "#f00" },
    { id: "4", kind: "text", x: 0, y: 0, text: "袖子加长", color: "#f00" },
  ];
  assert.deepEqual(guide.annotationTextList(annotations), ["换成夜景", "袖子加长"]);
});

test("rough positions describe rectangles and drop duplicates", () => {
  const dims = { w: 1000, h: 1000 };
  const annotations = [
    { id: "1", kind: "rect", x: 10, y: 10, width: 100, height: 100, color: "#f00" },
    // 同一个方位只说一次。
    { id: "2", kind: "rect", x: 20, y: 20, width: 100, height: 100, color: "#f00" },
    { id: "3", kind: "rect", x: 800, y: 800, width: 100, height: 100, color: "#f00" },
    { id: "4", kind: "rect", x: 450, y: 450, width: 100, height: 100, color: "#f00" },
    // 箭头和文字不进这句。
    { id: "5", kind: "arrow", x: 0, y: 900, width: 50, height: 50, color: "#f00" },
  ];
  assert.deepEqual(guide.annotationCoarsePositions(annotations, dims), ["左上部", "右下部", "中部"]);

  // 往左上拖出来的框 width/height 是负的，中心点照样算对。
  const dragged = [{ id: "1", kind: "rect", x: 900, y: 900, width: -100, height: -100, color: "#f00" }];
  assert.deepEqual(guide.annotationCoarsePositions(dragged, dims), ["右下部"]);

  // 没有尺寸就不说方位。
  assert.deepEqual(guide.annotationCoarsePositions(annotations, null), []);
  assert.deepEqual(guide.annotationCoarsePositions(annotations, { w: 0, h: 0 }), []);
});

test("the prompt explains the two images and lists the annotated words", () => {
  const annotations = [
    { id: "1", kind: "rect", x: 10, y: 10, width: 100, height: 100, color: "#f00" },
    { id: "2", kind: "text", x: 0, y: 0, text: "换成夜景", color: "#f00" },
  ];
  const prompt = guide.applyAnnotationGuidePrompt("把这里改掉", annotations, { w: 1000, h: 1000 });
  // 原来的提示词在最前面。
  assert.match(prompt, /^把这里改掉\n/);
  // 两张图各是什么，说清楚。
  assert.match(prompt, /第 1 张是要修改的原图/);
  assert.match(prompt, /第 2 张是同一张图加了标注的说明图/);
  // 交代最终输出里不要留标注。
  assert.match(prompt, /不要出现任何标注框、箭头、线条或标注文字/);
  // 粗略方位作补充。
  assert.match(prompt, /标注区域大致在左上部/);
  // 文字标注列出来。
  assert.match(prompt, /标注里的文字：「换成夜景」/);

  // 没有矩形时不硬说方位。
  const noRect = guide.applyAnnotationGuidePrompt("改一下", [annotations[1]], { w: 1000, h: 1000 });
  assert.ok(!noRect.includes("大致在"));

  // 没有文字标注就不列那一行。
  const noText = guide.applyAnnotationGuidePrompt("改一下", [annotations[0]], { w: 1000, h: 1000 });
  assert.ok(!noText.includes("标注里的文字"));

  // 一处标注都没有时提示词原样不动。
  assert.equal(guide.applyAnnotationGuidePrompt("原样", [], null), "原样");

  // 提示词是空的也不会多出前导换行。
  assert.ok(!guide.applyAnnotationGuidePrompt("", annotations, null).startsWith("\n"));
});

test("the workbench notice counts the annotations it will send", () => {
  assert.equal(guide.annotationGuideNotice(3), "画布上的 3 处标注会画成一张说明图，和原图一起发出");
});

test("the guide file name records the size it was drawn at", () => {
  assert.equal(guide.annotationGuideFileName({ w: 1024, h: 768 }), "标注说明-1024x768.png");
});

test("rendering refuses impossible inputs instead of sending a broken image", async () => {
  await assert.rejects(
    () => guide.renderAnnotationGuideDataURL({ sourceURL: "", dimensions: { w: 10, h: 10 }, annotations: [] }),
    /没有可用的原图/,
  );
  await assert.rejects(
    () => guide.renderAnnotationGuideDataURL({ sourceURL: "data:image/png;base64,AAAA", dimensions: { w: 0, h: 10 }, annotations: [] }),
    /原图尺寸无效/,
  );
});
