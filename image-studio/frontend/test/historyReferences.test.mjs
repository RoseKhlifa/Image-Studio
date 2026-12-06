import assert from "node:assert/strict";
import test from "node:test";

const refs = await import("../src/lib/historyReferences.ts");

test("an edit record lists every source in request order", () => {
  const item = { mode: "edit", parentId: "C:\\out\\a.png", sourcePaths: ["C:\\out\\a.png", " D:\\imports\\b.png ", "", "C:\\out\\a.png", "D:\\imports\\c.png"] };
  assert.deepEqual(refs.historyReferencePaths(item), ["C:\\out\\a.png", "D:\\imports\\b.png", "D:\\imports\\c.png"]);
});

test("older records fall back to the first source they kept", () => {
  assert.deepEqual(refs.historyReferencePaths({ mode: "edit", parentId: "/data/imports/a.png" }), ["/data/imports/a.png"]);
  assert.deepEqual(refs.historyReferencePaths({ mode: "edit", parentId: "/data/imports/a.png", sourcePaths: [] }), ["/data/imports/a.png"]);
  // 不像路径的 parentId 不当成文件。
  assert.deepEqual(refs.historyReferencePaths({ mode: "edit", parentId: "9b1d3c" }), []);
});

test("text-to-image records have no references", () => {
  assert.deepEqual(refs.historyReferencePaths({ mode: "generate", sourcePaths: ["/a.png"], parentId: "/a.png" }), []);
  assert.deepEqual(refs.historyReferencePaths(null), []);
});

test("cleaning keeps the cap and ignores junk", () => {
  const many = Array.from({ length: 40 }, (_, i) => `/p/${i}.png`);
  assert.equal(refs.cleanReferencePaths(many).length, refs.MAX_HISTORY_REFERENCE_PATHS);
  assert.deepEqual(refs.cleanReferencePaths([null, 3, "/x.png", {}]), ["/x.png"]);
  assert.deepEqual(refs.cleanReferencePaths(undefined), []);
});

test("labels and names match what the composer shows", () => {
  assert.equal(refs.referenceLabel(0), "源图");
  assert.equal(refs.referenceLabel(2), "参考 2");
  // 导入目录里的副本名字带 12 位内容哈希，显示时去掉。
  assert.equal(refs.referenceFileName("C:\\data\\imports\\My-Photo-1a2b3c4d5e6f.png"), "My-Photo.png");
  assert.equal(refs.referenceFileName("/data/imports/20261206-101500-cat.jpg"), "20261206-101500-cat.jpg");
  assert.equal(refs.referenceFileName("/out/images/result.webp"), "result.webp");
});

test("regeneration is held back only by canvas drafts that belong to another image", () => {
  const clean = { maskDataURL: null, maskTargetPath: null, strokes: [], annotations: [], sources: [] };
  assert.equal(refs.regenerateBlockReason(clean, "/a.png"), null);
  // 蒙版画的正是第一张源图：带上，重抽一次同样的局部重绘。
  assert.equal(refs.regenerateBlockReason({ ...clean, maskDataURL: "data:x", maskTargetPath: "/a.png" }, "/a.png"), null);
  assert.match(refs.regenerateBlockReason({ ...clean, maskDataURL: "data:x", maskTargetPath: "/b.png" }, "/a.png"), /蒙版/);
  // 只有橡皮擦笔触不算蒙版。
  assert.equal(refs.regenerateBlockReason({ ...clean, strokes: [{ erase: true }] }, "/a.png"), null);
  // 没记目标时按输入框第一张算。
  assert.match(refs.regenerateBlockReason({ ...clean, strokes: [{}], sources: [{ path: "/b.png" }] }, "/a.png"), /蒙版/);
  assert.match(refs.regenerateBlockReason({ ...clean, annotations: [{}] }, "/a.png"), /标注/);
});

test("the hint for unusable images fits the platform", () => {
  const workbench = refs.regenerateUnusableMessage(2, { isAndroid: false, canPutBack: true });
  assert.match(workbench, /2 张源图或参考图用不了/);
  assert.match(workbench, /不在应用目录里/);
  assert.match(workbench, /在详情里把还在的放回输入框/);
  // Linux 的旧界面，详情里没有放回按钮。
  const linux = refs.regenerateUnusableMessage(1, { isAndroid: false, canPutBack: false });
  assert.match(linux, /不在应用目录里/);
  assert.doesNotMatch(linux, /放回输入框/);
  // 安卓没有应用目录的限制，也没有放回按钮。
  const android = refs.regenerateUnusableMessage(1, { isAndroid: true, canPutBack: false });
  assert.match(android, /1 张源图或参考图用不了（文件被移走或删掉了）/);
  assert.doesNotMatch(android, /应用目录|放回输入框/);
});
