import assert from "node:assert/strict";
import test from "node:test";

const lib = await import("../src/lib/imageExport.ts");

test("最长边等比缩放，只缩不放", () => {
  // 横图按宽度缩。
  assert.deepEqual(lib.scaleToMaxEdge(4000, 3000, 2048), { width: 2048, height: 1536 });
  // 竖图按高度缩。
  assert.deepEqual(lib.scaleToMaxEdge(3000, 4000, 2048), { width: 1536, height: 2048 });
  // 原图比上限小就原样输出，不放大。
  assert.deepEqual(lib.scaleToMaxEdge(800, 600, 2048), { width: 800, height: 600 });
  // 0 = 不限。
  assert.deepEqual(lib.scaleToMaxEdge(4000, 3000, 0), { width: 4000, height: 3000 });
  // 正好等于上限时不动。
  assert.deepEqual(lib.scaleToMaxEdge(2048, 1024, 2048), { width: 2048, height: 1024 });
});

test("缩放结果取整，且至少 1 像素", () => {
  const thin = lib.scaleToMaxEdge(4000, 3, 1080);
  assert.equal(thin.width, 1080);
  // 3 * 1080 / 4000 = 0.81 → 不能变成 0。
  assert.equal(thin.height, 1);
  assert.deepEqual(lib.scaleToMaxEdge(1001, 1001, 1000), { width: 1000, height: 1000 });
  // 脏数据不能算出 NaN。
  assert.deepEqual(lib.scaleToMaxEdge(0, 0, 1080), { width: 1, height: 1 });
});

test("原格式落到真正能编的三种上", () => {
  assert.equal(lib.resolveExportFormat("origin", "jpeg"), "jpeg");
  assert.equal(lib.resolveExportFormat("origin", "jpg"), "jpeg");
  assert.equal(lib.resolveExportFormat("origin", "webp"), "webp");
  assert.equal(lib.resolveExportFormat("origin", "png"), "png");
  // 认不出来的一律按 PNG 编。
  assert.equal(lib.resolveExportFormat("origin", ""), "png");
  assert.equal(lib.resolveExportFormat("origin", "bmp"), "png");
  // 明确选了格式就不看原图。
  assert.equal(lib.resolveExportFormat("jpeg", "png"), "jpeg");
  assert.equal(lib.resolveExportFormat("png", "jpeg"), "png");
});

test("原图格式优先看存盘路径的后缀", () => {
  assert.equal(lib.exportSourceFormat({ savedPath: "C:\\out\\a.JPG", outputFormat: "png" }), "jpeg");
  assert.equal(lib.exportSourceFormat({ savedPath: "/out/a.webp" }), "webp");
  // 没有路径就看记录里的 outputFormat。
  assert.equal(lib.exportSourceFormat({ outputFormat: "webp" }), "webp");
  assert.equal(lib.exportSourceFormat({ savedPath: "", outputFormat: "jpeg" }), "jpeg");
  // 什么都没有时按 PNG。
  assert.equal(lib.exportSourceFormat({}), "png");
  assert.equal(lib.exportSourceFormat(null), "png");
  // 没有后缀的路径不该把整个路径当后缀。
  assert.equal(lib.exportSourceFormat({ savedPath: "/out/noext" }), "png");
});

test("文件名后缀跟着格式变", () => {
  assert.equal(lib.exportFileName("cat.png", "jpeg"), "cat.jpg");
  assert.equal(lib.exportFileName("cat.jpeg", "webp"), "cat.webp");
  assert.equal(lib.exportFileName("cat.webp", "png"), "cat.png");
  // 原来没后缀就直接加。
  assert.equal(lib.exportFileName("image-generate-1a2b3c4d", "jpeg"), "image-generate-1a2b3c4d.jpg");
  // 名字里有点不会被当成后缀砍掉。
  assert.equal(lib.exportFileName("v1.2-cat.png", "png"), "v1.2-cat.png");
  // 空名字兜底。
  assert.equal(lib.exportFileName("", "png"), "image.png");
  assert.equal(lib.exportFileName("   ", "jpeg"), "image.jpg");
  assert.equal(lib.exportFileName(".png", "png"), "image.png");
});

test("后缀和 MIME，以及质量对哪些格式有效", () => {
  assert.equal(lib.exportExtension("jpeg"), "jpg");
  assert.equal(lib.exportExtension("webp"), "webp");
  assert.equal(lib.exportExtension("png"), "png");
  assert.equal(lib.exportMimeType("jpeg"), "image/jpeg");
  assert.equal(lib.exportMimeType("webp"), "image/webp");
  assert.equal(lib.exportMimeType("png"), "image/png");
  assert.equal(lib.exportUsesQuality("jpeg"), true);
  assert.equal(lib.exportUsesQuality("webp"), true);
  assert.equal(lib.exportUsesQuality("png"), false);
});

test("GIF 动图和 SVG 不给导出，并说明原因", () => {
  assert.match(lib.exportDisabledReason("gif"), /动图/);
  assert.match(lib.exportDisabledReason("svg"), /矢量图/);
  assert.equal(lib.exportDisabledReason("png"), null);
  assert.equal(lib.exportDisabledReason("jpeg"), null);
  assert.equal(lib.exportDisabledReason("webp"), null);
  assert.equal(lib.exportDisabledReason(""), null);
  // 大写后缀也要挡住。
  assert.match(lib.exportDisabledReason("GIF"), /动图/);
});

test("选项清洗：格式、质量、最长边都夹到合法范围", () => {
  assert.deepEqual(lib.normalizeExportSettings({ format: "webp", quality: 70, maxEdge: 1080 }),
    { format: "webp", quality: 70, maxEdge: 1080 });
  // 认不出来的格式回到原格式。
  assert.equal(lib.normalizeExportSettings({ format: "tiff" }).format, "origin");
  assert.equal(lib.normalizeExportSettings({}).format, "origin");
  // 质量夹到 1–100，默认 85。
  assert.equal(lib.normalizeExportSettings({ quality: 0 }).quality, 1);
  assert.equal(lib.normalizeExportSettings({ quality: 999 }).quality, 100);
  assert.equal(lib.normalizeExportSettings({ quality: "abc" }).quality, 85);
  assert.equal(lib.normalizeExportSettings({ quality: 85.4 }).quality, 85);
  // 0 和负数都是「不限」。
  assert.equal(lib.normalizeExportSettings({ maxEdge: 0 }).maxEdge, 0);
  assert.equal(lib.normalizeExportSettings({ maxEdge: -5 }).maxEdge, 0);
  assert.equal(lib.normalizeExportSettings({ maxEdge: "x" }).maxEdge, 0);
  // 太小 / 太大的自定义值夹到区间里。
  assert.equal(lib.normalizeExportSettings({ maxEdge: 3 }).maxEdge, lib.MIN_EXPORT_EDGE);
  assert.equal(lib.normalizeExportSettings({ maxEdge: 99999 }).maxEdge, lib.MAX_EXPORT_EDGE);
  // 非对象输入回默认值。
  assert.deepEqual(lib.normalizeExportSettings(null), lib.DEFAULT_EXPORT_SETTINGS);
  assert.deepEqual(lib.normalizeExportSettings("nope"), lib.DEFAULT_EXPORT_SETTINGS);
});

test("上次用的设置记在 localStorage，读写都不会炸", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  // 没存过就是默认值。
  assert.deepEqual(lib.loadExportSettings(), lib.DEFAULT_EXPORT_SETTINGS);
  lib.persistExportSettings({ format: "jpeg", quality: 60, maxEdge: 1080 });
  assert.deepEqual(lib.loadExportSettings(), { format: "jpeg", quality: 60, maxEdge: 1080 });
  // 存进去的脏值读出来也是合法的。
  lib.persistExportSettings({ format: "tiff", quality: 500, maxEdge: -1 });
  assert.deepEqual(lib.loadExportSettings(), { format: "origin", quality: 100, maxEdge: 0 });

  // 坏 JSON 不该抛。
  store.set("image-studio.export.settings", "{not json");
  assert.deepEqual(lib.loadExportSettings(), lib.DEFAULT_EXPORT_SETTINGS);

  // 无痕窗口 / 禁了站点数据：读写都抛，也要稳。
  globalThis.localStorage = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
    removeItem() { throw new Error("blocked"); },
  };
  assert.deepEqual(lib.loadExportSettings(), lib.DEFAULT_EXPORT_SETTINGS);
  assert.doesNotThrow(() => lib.persistExportSettings(lib.DEFAULT_EXPORT_SETTINGS));
  delete globalThis.localStorage;
});

test("没有 document 时 WebP 探测返回 false，不抛", () => {
  // Node 里没有 document：探测只能回 false，不能把调用方炸掉。
  assert.equal(lib.canEncodeWebP(), false);
});
