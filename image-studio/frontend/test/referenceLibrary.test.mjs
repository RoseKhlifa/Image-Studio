import assert from "node:assert/strict";
import test from "node:test";

const lib = await import("../src/lib/referenceLibrary.ts");

function makeItem(id, patch = {}) {
  return { id, name: `图 ${id}`, category: "product", path: `C:/imports/${id}.png`, createdAt: 1000, ...patch };
}

test("分类就是约定的五类", () => {
  assert.deepEqual(lib.REFERENCE_CATEGORIES.map((item) => item.id), ["character", "product", "scene", "style", "other"]);
  assert.deepEqual(lib.REFERENCE_CATEGORIES.map((item) => item.label), ["角色", "商品", "场景", "风格", "其他"]);
  assert.equal(lib.referenceCategoryLabel("character"), "角色");
});

test("normalizeReferenceCategory 不认识的归到其他", () => {
  assert.equal(lib.normalizeReferenceCategory("scene"), "scene");
  assert.equal(lib.normalizeReferenceCategory("nope"), "other");
  assert.equal(lib.normalizeReferenceCategory(undefined), "other");
});

test("normalizeReferenceItem 要求有 id 和路径", () => {
  assert.equal(lib.normalizeReferenceItem(null), null);
  assert.equal(lib.normalizeReferenceItem({ id: "a" }), null);
  assert.equal(lib.normalizeReferenceItem({ path: "C:/a.png" }), null);
  const item = lib.normalizeReferenceItem({ id: " a ", path: " C:/a.png ", name: "  红色 水杯 ", category: "bad", createdAt: 5 });
  assert.deepEqual(item, { id: "a", name: "红色 水杯", category: "other", path: "C:/a.png", createdAt: 5 });
});

test("没有名字时用文件名兜底", () => {
  const item = lib.normalizeReferenceItem({ id: "a", path: "C:/imports/杯子-01.png", createdAt: 1 });
  assert.equal(item.name, "杯子-01");
});

test("名字长度有上限", () => {
  const long = "字".repeat(80);
  assert.equal(lib.normalizeReferenceName(long).length, lib.MAX_REFERENCE_NAME_LENGTH);
  assert.equal(lib.normalizeReferenceName("  多  空格  "), "多 空格");
  assert.equal(lib.normalizeReferenceName(42), "");
});

test("normalizeReferenceLibrary 丢坏数据、按 id 去重", () => {
  const items = lib.normalizeReferenceLibrary([
    makeItem("a"),
    makeItem("a", { name: "重复" }),
    { id: "", path: "C:/x.png" },
    "nope",
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, "a");
  assert.deepEqual(lib.normalizeReferenceLibrary("nope"), []);
});

test("超过上限时丢最旧的", () => {
  const raw = Array.from({ length: lib.MAX_REFERENCE_ITEMS + 5 }, (_, index) => makeItem(`i${index}`, { createdAt: index + 1 }));
  const items = lib.normalizeReferenceLibrary(raw);
  assert.equal(items.length, lib.MAX_REFERENCE_ITEMS);
  // 最新的在最前，最旧的几条被丢掉。
  assert.equal(items[0].createdAt, lib.MAX_REFERENCE_ITEMS + 5);
  assert.ok(items.every((item) => item.createdAt > 5));
  assert.equal(lib.isReferenceLibraryFull(items), true);
});

test("sortReferenceItems 最近用过的排前面", () => {
  const sorted = lib.sortReferenceItems([
    makeItem("old", { createdAt: 10 }),
    makeItem("new", { createdAt: 30 }),
    makeItem("used", { createdAt: 5, lastUsedAt: 90 }),
  ]);
  assert.deepEqual(sorted.map((item) => item.id), ["used", "new", "old"]);
});

test("addReferenceItem 放到最前并顶掉同 id 的旧条目", () => {
  const list = lib.addReferenceItem([makeItem("a", { createdAt: 10 })], makeItem("b", { createdAt: 20 }));
  assert.deepEqual(list.map((item) => item.id), ["b", "a"]);
  const replaced = lib.addReferenceItem(list, makeItem("a", { name: "改过", createdAt: 30 }));
  assert.equal(replaced.length, 2);
  assert.equal(replaced[0].id, "a");
  assert.equal(replaced[0].name, "改过");
});

test("addReferenceItem 满了也不超上限", () => {
  const full = Array.from({ length: lib.MAX_REFERENCE_ITEMS }, (_, index) => makeItem(`i${index}`, { createdAt: index + 1 }));
  const list = lib.addReferenceItem(full, makeItem("fresh", { createdAt: 999999 }));
  assert.equal(list.length, lib.MAX_REFERENCE_ITEMS);
  assert.equal(list[0].id, "fresh");
});

test("updateReferenceItem 改名改分类，空名字当没改", () => {
  const list = [makeItem("a"), makeItem("b")];
  const renamed = lib.updateReferenceItem(list, "a", { name: " 新名字 " });
  assert.equal(renamed[0].name, "新名字");
  assert.equal(renamed[1].name, list[1].name);
  assert.equal(lib.updateReferenceItem(list, "a", { name: "   " })[0].name, list[0].name);
  assert.equal(lib.updateReferenceItem(list, "a", { category: "scene" })[0].category, "scene");
  assert.equal(lib.updateReferenceItem(list, "a", { category: "bad" })[0].category, "other");
  assert.deepEqual(lib.updateReferenceItem(list, "missing", { name: "x" }), list);
});

test("removeReferenceItem 和 touchReferenceItem", () => {
  const list = [makeItem("a"), makeItem("b")];
  assert.deepEqual(lib.removeReferenceItem(list, "a").map((item) => item.id), ["b"]);
  assert.deepEqual(lib.removeReferenceItem(list, "missing"), list);
  assert.equal(lib.touchReferenceItem(list, "b", 777)[1].lastUsedAt, 777);
  assert.equal(lib.touchReferenceItem(list, "b", 777)[0].lastUsedAt, undefined);
});

test("按分类筛选和计数", () => {
  const list = [makeItem("a", { category: "character" }), makeItem("b", { category: "product" }), makeItem("c", { category: "character" })];
  assert.deepEqual(lib.filterReferencesByCategory(list, "all").map((item) => item.id), ["a", "b", "c"]);
  assert.deepEqual(lib.filterReferencesByCategory(list, "character").map((item) => item.id), ["a", "c"]);
  assert.deepEqual(lib.countReferencesByCategory(list), { character: 2, product: 1, scene: 0, style: 0, other: 0 });
});

test("defaultReferenceName 优先用提示词开头", () => {
  assert.equal(lib.defaultReferenceName({ prompt: "白底的陶瓷马克杯，柔光" }), "白底的陶瓷马克杯");
  assert.equal(lib.defaultReferenceName({ prompt: "一句特别长的提示词用来验证会被截断的情况" }), "一句特别长的提示词用来验");
  assert.equal(lib.defaultReferenceName({ prompt: "  ", fileName: "cup-01.png" }), "cup-01");
  assert.equal(lib.defaultReferenceName({ path: "C:/imports/dog.png" }), "dog");
  assert.equal(lib.defaultReferenceName({}), "参考图");
});

test("fileNameWithoutExtension 兼容两种分隔符", () => {
  assert.equal(lib.fileNameWithoutExtension("C:\\a\\b\\c.png"), "c");
  assert.equal(lib.fileNameWithoutExtension("/a/b/c.jpeg"), "c");
  assert.equal(lib.fileNameWithoutExtension("/a/b/.hidden"), ".hidden");
});

test("读写 localStorage 用 gptcodex 前缀的键", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  assert.equal(lib.REFERENCE_LIBRARY_KEY, "gptcodex.referenceLibrary");
  assert.deepEqual(lib.readStoredReferenceLibrary(), []);
  lib.writeStoredReferenceLibrary([makeItem("a")]);
  assert.deepEqual(lib.readStoredReferenceLibrary().map((item) => item.id), ["a"]);
  store.set(lib.REFERENCE_LIBRARY_KEY, "{不是 JSON");
  assert.deepEqual(lib.readStoredReferenceLibrary(), []);
  delete globalThis.localStorage;
});
