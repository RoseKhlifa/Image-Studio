import assert from "node:assert/strict";
import test from "node:test";
import "fake-indexeddb/auto";
import * as web from "../src/lib/historyIndexedDB.ts";
import * as storage from "../src/lib/storage.ts";
import { createFakeLibrary } from "./fakeHostLibrary.mjs";

// 星标和「按出图文件找记录」在两种存储上都要能用：桌面的数据库（宿主方法）和
// WebView 的 IndexedDB（浏览器预览、旧版安卓壳）。

const realWindow = globalThis.window;

function useHost(service) {
  globalThis.window = { go: { backend: { Service: service } } };
  storage.resetHistoryBackendForTests();
}

function item(id, createdAt, extra = {}) {
  return { id, createdAt, prompt: `prompt ${id}`, mode: "generate", size: "1024x1024", quality: "high", ...extra };
}

// 给假数据库补上这次新加的两个查询，照 Go 那边的语义实现。
function withStarredQueries(library) {
  const sorted = () => Array.from(library.docs.values())
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
    .map((doc) => JSON.parse(JSON.stringify(doc)));
  library.service.LibraryHistoryStarred = async (limit) => {
    const all = sorted().filter((doc) => doc.starred === true);
    return limit > 0 ? all.slice(0, limit) : all;
  };
  library.service.LibraryHistoryBySavedPath = async (path) => {
    if (!path || !path.trim()) return null;
    return sorted().find((doc) => doc.savedPath === path) ?? null;
  };
  return library;
}

test.beforeEach(async () => {
  globalThis.window = realWindow;
  storage.resetHistoryBackendForTests();
  await web.clearHistoryStorage();
});

test.after(() => {
  globalThis.window = realWindow;
});

// --- IndexedDB（浏览器预览 / 旧版安卓壳）--------------------------------

test("IndexedDB：只看星标能找到没加载出来的旧记录", async () => {
  // 几百条记录里只有两条加了星，而且都在最旧的那一头。
  const many = Array.from({ length: 300 }, (_, i) => item(`plain-${i}`, 100000 + i));
  await web.persistHistoryItems([
    ...many,
    item("star-old", 100, { starred: true }),
    item("star-new", 200, { starred: true }),
    item("not-starred", 300, { starred: false }),
  ]);

  const starred = await storage.loadStarredHistory();
  assert.deepEqual(starred.map((entry) => entry.id), ["star-new", "star-old"]);
  // 翻第一页根本看不到它们，证明筛选确实在存储层做。
  const firstPage = await storage.loadHistoryPage({ limit: 24 });
  assert.equal(firstPage.items.some((entry) => entry.id === "star-old"), false);
});

test("IndexedDB：取消星标后不再出现在列表里", async () => {
  await web.persistHistoryItems([item("a", 100, { starred: true })]);
  assert.equal((await storage.loadStarredHistory()).length, 1);

  // 取消星标就是把同一条整体存回去。
  await storage.persistHistoryItem(item("a", 100, { starred: false }));
  assert.deepEqual(await storage.loadStarredHistory(), []);

  // 再加回来也行，而且没有多出一条。
  await storage.persistHistoryItem(item("a", 100, { starred: true }));
  assert.equal((await storage.loadStarredHistory()).length, 1);
  assert.equal((await web.loadAllHistory()).length, 1);
});

test("IndexedDB：limit 只取最新的几条", async () => {
  await web.persistHistoryItems([
    item("s1", 100, { starred: true }),
    item("s2", 200, { starred: true }),
    item("s3", 300, { starred: true }),
  ]);
  const two = await storage.loadStarredHistory(2);
  assert.deepEqual(two.map((entry) => entry.id), ["s3", "s2"]);
});

test("IndexedDB：按出图文件找记录", async () => {
  await web.persistHistoryItems([
    item("a", 100, { savedPath: "C:/out/a.png" }),
    item("b", 200, { savedPath: "C:/out/b.png" }),
    item("c", 300),
  ]);
  assert.equal((await storage.loadHistoryBySavedPath("C:/out/b.png")).id, "b");
  assert.equal(await storage.loadHistoryBySavedPath("C:/out/zzz.png"), null);
  assert.equal(await storage.loadHistoryBySavedPath("  "), null);
  assert.equal(await storage.loadHistoryBySavedPath(""), null);
});

test("IndexedDB：筛星标和按文件查都算存储层能做", async () => {
  assert.equal(await storage.historyStorageCanFilterStarred(), true);
  assert.equal(await storage.historyStorageCanQuerySavedPath(), true);
});

// --- 宿主数据库（桌面端）-----------------------------------------------

test("数据库：星标和按出图文件查都走宿主的方法", async () => {
  const library = withStarredQueries(createFakeLibrary({ importedAt: 1 }));
  useHost(library.service);
  await storage.persistHistoryItems([
    item("plain", 500, { savedPath: "C:/out/plain.png" }),
    item("star-old", 100, { starred: true, savedPath: "C:/out/old.png" }),
    item("star-new", 200, { starred: true, savedPath: "C:/out/new.png" }),
  ]);

  const starred = await storage.loadStarredHistory();
  assert.deepEqual(starred.map((entry) => entry.id), ["star-new", "star-old"]);
  assert.equal((await storage.loadHistoryBySavedPath("C:/out/old.png")).id, "star-old");
  assert.equal(await storage.loadHistoryBySavedPath("C:/out/nope.png"), null);
  assert.equal(await storage.historyStorageCanFilterStarred(), true);
  assert.equal(await storage.historyStorageCanQuerySavedPath(), true);
});

test("数据库：加星就是把同一条存回去，不会多出记录", async () => {
  const library = withStarredQueries(createFakeLibrary({ importedAt: 1 }));
  useHost(library.service);
  await storage.persistHistoryItems([item("a", 100, { savedPath: "C:/out/a.png" })]);
  await storage.persistHistoryItem(item("a", 100, { savedPath: "C:/out/a.png", starred: true }));

  assert.equal(library.docs.size, 1);
  assert.equal(library.docs.get("a").starred, true);
  assert.equal((await storage.loadStarredHistory()).length, 1);
});

test("旧版宿主没有这两个方法时退回只筛已加载的", async () => {
  // 有数据库但没有新方法：loadStarredHistory 返回 null，界面据此提示用户。
  const library = createFakeLibrary({ importedAt: 1 });
  useHost(library.service);
  await storage.persistHistoryItems([item("a", 100, { starred: true })]);

  assert.equal(await storage.loadStarredHistory(), null);
  assert.equal(await storage.loadHistoryBySavedPath("C:/out/a.png"), null);
  assert.equal(await storage.historyStorageCanFilterStarred(), false);
  assert.equal(await storage.historyStorageCanQuerySavedPath(), false);
});

// --- 批量删除 -----------------------------------------------------------

test("批量删除：数据库一次调用删掉整批", async () => {
  const library = withStarredQueries(createFakeLibrary({ importedAt: 1 }));
  useHost(library.service);
  await storage.persistHistoryItems([item("a", 100), item("b", 200), item("c", 300)]);

  await storage.removeHistoryItems(["a", "c", "", "   ", "a"]);
  assert.deepEqual(Array.from(library.docs.keys()), ["b"]);
});

test("批量删除：IndexedDB 上逐条删，空清单什么都不做", async () => {
  await web.persistHistoryItems([item("a", 100), item("b", 200)]);
  await storage.removeHistoryItems([]);
  assert.equal((await web.loadAllHistory()).length, 2);

  await storage.removeHistoryItems(["a"]);
  const left = await web.loadAllHistory();
  assert.deepEqual(left.map((entry) => entry.id), ["b"]);
});

test("批量删除只删记录，不碰图片文件的路径信息", async () => {
  await web.persistHistoryItems([item("a", 100, { savedPath: "C:/out/a.png" })]);
  // 删之前先确认拿得到路径（store 要靠它去移回收站）。
  assert.equal((await storage.loadHistoryBySavedPath("C:/out/a.png")).id, "a");
  await storage.removeHistoryItems(["a"]);
  assert.equal(await storage.loadHistoryBySavedPath("C:/out/a.png"), null);
});
