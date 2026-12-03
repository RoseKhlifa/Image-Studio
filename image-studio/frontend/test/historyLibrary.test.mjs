import assert from "node:assert/strict";
import test from "node:test";
import "fake-indexeddb/auto";
import { IDBIndex } from "fake-indexeddb";
import * as web from "../src/lib/historyIndexedDB.ts";
import * as storage from "../src/lib/storage.ts";
import { createFakeLibrary } from "./fakeHostLibrary.mjs";

const realWindow = globalThis.window;

function useHost(service) {
  globalThis.window = { go: { backend: { Service: service } } };
  storage.resetHistoryBackendForTests();
}

function item(id, createdAt, extra = {}) {
  return { id, createdAt, prompt: `prompt ${id}`, mode: "generate", size: "1024x1024", quality: "high", ...extra };
}

function sentFor(library, id) {
  return library.puts.filter((doc) => doc.id === id).at(-1);
}

test.beforeEach(async () => {
  globalThis.window = realWindow;
  storage.resetHistoryBackendForTests();
  await web.clearHistoryStorage();
});

test.after(() => {
  globalThis.window = realWindow;
});

test("the first start with a library moves webview and compat history into it and empties IndexedDB", async () => {
  await web.persistHistoryItems([
    item("on-disk", 3000, { savedPath: "C:/out/on-disk.png", thumbPath: "C:/thumbs/on-disk.avif", imageId: "img-1", previewUrl: "/media/preview/img-1" }),
    item("in-memory", 2000, { savedPath: "memory://in-memory" }),
    item("both", 1500, { prompt: "webview copy" }),
  ]);
  await web.persistHistoryFullImages([{ id: "in-memory", imageB64: "AQID" }]);
  const library = createFakeLibrary({
    compat: {
      history: [item("compat-only", 1000, { savedPath: "memory://compat-only" }), item("both", 1500, { prompt: "compat copy" })],
      historyFull: [{ id: "compat-only", imageB64: "BAUG" }],
    },
  });
  useHost(library.service);

  assert.equal(await storage.usesHistoryLibrary(), true);
  assert.equal(await storage.historyLibraryIsComplete(), true);
  assert.deepEqual(storage.webHistoryImportState(), { running: false, imported: 4, failed: false });
  assert.deepEqual(new Set(library.docs.keys()), new Set(["on-disk", "in-memory", "both", "compat-only"]));
  assert.equal(sentFor(library, "in-memory").imageB64, "AQID", "images kept in IndexedDB travel with their item");
  assert.equal(sentFor(library, "compat-only").imageB64, "BAUG");
  assert.equal(sentFor(library, "both").prompt, "webview copy", "the webview copy wins over the compat file");
  const onDisk = sentFor(library, "on-disk");
  assert.equal(onDisk.imageB64, undefined);
  assert.equal(onDisk.imageId, undefined, "media URLs only valid in one session are not stored");
  assert.equal(onDisk.previewUrl, undefined);
  assert.ok(Number(library.meta.get("web_imported_at")) > 0);
  assert.deepEqual(await web.loadAllHistory(), []);
  assert.equal(await web.loadHistoryFullImage("in-memory"), "");

  const first = await storage.loadHistoryPage({ limit: 2 });
  assert.deepEqual(first.items.map((entry) => entry.id), ["on-disk", "in-memory"]);
  assert.deepEqual(first.nextCursor, { createdAt: 2000, id: "in-memory" });
  const second = await storage.loadHistoryPage({ limit: 2, cursor: first.nextCursor });
  assert.deepEqual(second.items.map((entry) => entry.id), ["both", "compat-only"]);
  assert.equal(second.nextCursor, null);
});

test("when IndexedDB cannot be read the library is used but the import runs again next start", async () => {
  await web.persistHistoryItems([item("web-1", 2000)]);
  const library = createFakeLibrary({ compat: { history: [item("compat-1", 1000)] } });
  useHost(library.service);
  const openCursor = IDBIndex.prototype.openCursor;
  IDBIndex.prototype.openCursor = function () { throw new Error("storage is gone"); };
  try {
    assert.equal(await storage.usesHistoryLibrary(), true);
    assert.equal(await storage.historyLibraryIsComplete(), false);
  } finally {
    IDBIndex.prototype.openCursor = openCursor;
  }
  assert.deepEqual(Array.from(library.docs.keys()), ["compat-1"]);
  assert.equal(library.meta.has("web_imported_at"), false);

  storage.resetHistoryBackendForTests();
  assert.equal(await storage.historyLibraryIsComplete(), true);
  assert.deepEqual(new Set(library.docs.keys()), new Set(["compat-1", "web-1"]));
  assert.deepEqual(await web.loadAllHistory(), []);
});

test("a failed import keeps history in IndexedDB and leaves it there", async () => {
  await web.persistHistoryItems([item("web-1", 2000)]);
  const library = createFakeLibrary();
  library.service.LibraryHistoryPut = async () => { throw new Error("disk full"); };
  useHost(library.service);

  assert.equal(await storage.usesHistoryLibrary(), false);
  assert.equal(storage.webHistoryImportState().failed, true);
  assert.equal(library.meta.has("web_imported_at"), false);
  await storage.persistHistoryItem(item("web-2", 3000));
  assert.deepEqual((await web.loadAllHistory()).map((entry) => entry.id), ["web-2", "web-1"]);
});

test("the import reports that it is running so the app can say why startup is slow", async () => {
  await web.persistHistoryItems([item("slow-import", 10, { savedPath: "memory://slow-import" })]);
  await web.persistHistoryFullImages([{ id: "slow-import", imageB64: "AQID" }]);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  useHost(createFakeLibrary({ putDelay: () => gate }).service);
  const choosing = storage.usesHistoryLibrary();
  for (let i = 0; i < 50 && !storage.webHistoryImportState().running; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(storage.webHistoryImportState().running, true);
  release();
  assert.equal(await choosing, true);
  assert.deepEqual(storage.webHistoryImportState(), { running: false, imported: 1, failed: false });
});

test("hosts without a working library keep using IndexedDB", async () => {
  useHost(createFakeLibrary({ failStatus: true }).service);
  assert.equal(await storage.usesHistoryLibrary(), false);
  await storage.persistHistoryItems([item("a", 1)]);
  assert.deepEqual((await storage.loadAllHistory()).map((entry) => entry.id), ["a"]);

  useHost({});
  assert.equal(await storage.usesHistoryLibrary(), false);
});

test("after the import only newer leftovers in IndexedDB are added to the library", async () => {
  const library = createFakeLibrary({ importedAt: 5000 });
  library.docs.set("kept", item("kept", 4000, { prompt: "library copy" }));
  await web.persistHistoryItems([
    item("deleted-later", 4500),
    item("kept", 4000, { prompt: "stale webview copy" }),
    item("fresh", 6000, { savedPath: "memory://fresh" }),
  ]);
  await web.persistHistoryFullImages([{ id: "fresh", imageB64: "AQID" }]);
  useHost(library.service);

  assert.equal(await storage.historyLibraryIsComplete(), true);
  assert.deepEqual(new Set(library.docs.keys()), new Set(["kept", "fresh"]));
  assert.equal(library.docs.get("kept").prompt, "library copy");
  assert.equal(sentFor(library, "fresh").imageB64, "AQID");
  assert.deepEqual(await web.loadAllHistory(), []);
});

test("in library mode saves send clean documents and deletes go to the library", async () => {
  const library = createFakeLibrary({ importedAt: 1 });
  useHost(library.service);
  await storage.persistHistoryItems([
    item("a", 10, {
      savedPath: "C:/out/a.png", imageId: "img-a", previewUrl: "/media/preview/img-a", fullUrl: "/media/full/img-a",
      imageBlob: new Blob([new Uint8Array([1])]), previewBlob: new Blob([new Uint8Array([2])]),
    }),
    item("b", 20, { savedPath: "memory://b", imageB64: "AQID" }),
    item("", 30),
    item("no-time", 0),
  ]);
  const a = sentFor(library, "a");
  for (const key of ["imageBlob", "previewBlob", "imageId", "previewUrl", "fullUrl"]) {
    assert.equal(key in a, false, `${key} must not be stored`);
  }
  assert.equal(sentFor(library, "b").imageB64, "AQID");
  assert.deepEqual(new Set(library.docs.keys()), new Set(["a", "b"]));
  assert.equal(await storage.loadHistoryFullImage("b"), "");
  assert.deepEqual((await storage.loadAllHistory()).map((entry) => entry.id), ["b", "a"]);

  assert.deepEqual(await storage.removeHistoryOlderThan(15), ["a"]);
  await storage.removeHistoryItem("b");
  assert.equal(library.docs.size, 0);
  await storage.persistHistoryItem(item("c", 40));
  assert.deepEqual(await storage.clearHistoryStorage(), ["c"]);
});

test("history from another client only adds items the library does not have", async () => {
  const library = createFakeLibrary({ importedAt: 1 });
  library.docs.set("existing", item("existing", 100, { prompt: "full document", extraField: 1 }));
  useHost(library.service);
  await storage.persistImportedHistory(
    [item("existing", 100, { prompt: "partial copy" }), item("new", 200, { savedPath: "memory://new" })],
    [{ id: "new", imageB64: "AQID" }],
  );
  assert.equal(library.docs.get("existing").prompt, "full document");
  assert.equal(library.docs.get("existing").extraField, 1);
  assert.equal(sentFor(library, "new").imageB64, "AQID");
  assert.equal(sentFor(library, "existing"), undefined);
});

test("waiting for history writes covers saves still in flight", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const library = createFakeLibrary({ importedAt: 1, putDelay: () => gate });
  useHost(library.service);
  await storage.usesHistoryLibrary();
  const save = storage.persistHistoryItem(item("slow", 10));
  let settled = false;
  const waiting = storage.historyWritesSettled().then(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(settled, false);
  release();
  await save;
  await waiting;
  assert.equal(settled, true);
  assert.ok(library.docs.has("slow"));
});

test("with a complete library the compat export leaves history to the host", async () => {
  const library = createFakeLibrary({ importedAt: 1 });
  let saved = null;
  library.service.SaveCompatibilityState = async (state) => { saved = state; };
  useHost(library.service);
  await storage.persistHistoryItem(item("in-library", 10));
  const compat = await import(`../src/lib/compatState.ts?library-export=${Date.now()}`);
  await compat.exportCompatibilityStateNow({
    history: [item("visible", 20, { imageB64: "AAAA" })],
    profiles: [], activeProfileId: "", aiProfileId: "", proxyMode: "system", proxyURL: "", theme: "system", fontScale: 1,
    outputFormat: "png", frameCount: 12, frameDurationMs: 80, background: "auto", outputCompression: 100,
    inputFidelity: "auto", imageStyle: "default", moderation: "low", userIdentifier: "", partialImages: 1,
    protectStreamPreview: true, autoRetryEnabled: true, autoRetryCount: 5, promptTemplates: [], promptHistory: [],
    presets: [], customAspectRatios: [], kernelRuntimeMode: "auto", keepLogs: false, cleanupPreviewCacheOnExit: false,
    ignoredReleaseTag: "", completionSound: { enabled: true, mode: "default", customName: "", customDataURL: "" },
    completionNotification: { enabled: false },
  });
  assert.ok(saved);
  assert.deepEqual(saved.history, []);
  assert.deepEqual(saved.historyFull, []);
});
