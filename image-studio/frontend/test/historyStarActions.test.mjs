import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import "fake-indexeddb/auto";

// 跑真实的 store，只把原生服务换成假的：星标、批量删除（含移到回收站）和导入时
// 读回生成参数。打包和假服务的搭法照 studioStoreWorkflow.test.mjs。

const output = await mkdtemp(`${tmpdir()}/image-studio-history-star-test-`);
await build({
  stdin: {
    contents: `export { useStudioStore } from "./src/state/studioStore.ts";
      export * as storage from "./src/lib/storage.ts";
      export { buildEmbeddedPNG } from "./test/helpers/embeddedPNG.ts";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
  },
  outfile: `${output}/store.mjs`, bundle: true, format: "esm", platform: "node",
  define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: "windows", PACKAGE_VERSION: "test" }) },
});

const preferences = new Map([["gptcodex.starPrompted", "1"]]);
globalThis.localStorage = {
  getItem: (key) => preferences.get(key) ?? null,
  setItem: (key, value) => preferences.set(key, String(value)),
  removeItem: (key) => preferences.delete(key),
};
globalThis.document = { visibilityState: "hidden", querySelector: () => null };

// Node 没有 FileReader，而导入走的是 fileToBase64（readAsDataURL）。
globalThis.FileReader = class {
  onload = null;
  onerror = null;
  error = null;
  result = null;
  readAsDataURL(file) {
    file.arrayBuffer().then(
      (buffer) => {
        this.result = `data:${file.type || "application/octet-stream"};base64,${Buffer.from(buffer).toString("base64")}`;
        this.onload?.();
      },
      (error) => {
        this.error = error;
        this.onerror?.();
      },
    );
  }
};

// --- 假的原生服务 --------------------------------------------------------

// 托管目录里的图；移到回收站时记一笔。
let trashCalls = [];
let trashFailures = new Map();
let importedCounter = 0;
const registeredAssets = new Map();
// 路径 → base64，给 ReadImageAsBase64 用（对话框选图那条路）。
const fileBytes = new Map();

const service = {
  async ImportImageFromB64(b64, name) {
    importedCounter += 1;
    const path = `C:/data/imports/${importedCounter}-${name}`;
    fileBytes.set(path, b64);
    return { path, imageB64: "" };
  },
  async RegisterImportedImageAsset(path) {
    registeredAssets.set(path, true);
    return { imageId: `asset-${registeredAssets.size}`, savedPath: path, previewUrl: `/media/preview/${registeredAssets.size}` };
  },
  async ReadImageAsBase64(path) {
    const found = fileBytes.get(path);
    if (!found) throw new Error("no such file");
    return found;
  },
  async MoveImagesToTrash(paths) {
    trashCalls.push([...paths]);
    return paths.map((path) => (trashFailures.has(path)
      ? { path, ok: false, error: trashFailures.get(path) }
      : { path, ok: true }));
  },
  // 对话框选图：由各个测试按需替换。
  async OpenImageDialog() {
    return null;
  },
};

globalThis.window = { runtime: {}, go: { backend: { Service: service } } };

const bundle = await import(pathToFileURL(`${output}/store.mjs`));
const { useStudioStore: store, storage, buildEmbeddedPNG } = bundle;
const baseline = store.getState();

test.beforeEach(async () => {
  trashCalls = [];
  trashFailures = new Map();
  importedCounter = 0;
  registeredAssets.clear();
  fileBytes.clear();
  service.OpenImageDialog = async () => null;
  await storage.clearHistoryStorage();
  storage.resetHistoryBackendForTests();
  store.setState({
    ...baseline,
    history: [], batchResults: [], toasts: [], sources: [], currentImage: null, compareB: null, resultDetail: null,
    imageModelID: "gpt-image-1", mode: "generate", prompt: "", negativePrompt: "", seed: 0,
    size: "1024x1024", quality: "medium", outputFormat: "png",
    pushToast(text, kind, ttl, action) {
      store.setState((state) => ({
        toasts: [...state.toasts, { id: `toast-${state.toasts.length}`, text, kind, ttl, action }],
      }));
    },
  });
});

test.after(async () => {
  await rm(output, { recursive: true, force: true });
});

function toastTexts() {
  return store.getState().toasts.map((toast) => toast.text);
}

function findToast(pattern) {
  return store.getState().toasts.find((toast) => pattern.test(toast.text));
}

async function waitFor(check, label = "condition") {
  const deadline = Date.now() + 4000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`store did not settle: ${label}`);
    await delay(5);
  }
}

function record(id, createdAt, extra = {}) {
  return {
    id, createdAt, prompt: `prompt ${id}`, mode: "generate", size: "1024x1024", quality: "high", ...extra,
  };
}

// --- 星标 ---------------------------------------------------------------

test("加星标写进存储，再点一次取消", async () => {
  const item = record("a", 1000, { savedPath: "C:/out/images/a.png" });
  await storage.persistHistoryItem(item);
  store.setState({ history: [item] });

  const starred = await store.getState().toggleHistoryStar("a");
  assert.equal(starred, true);
  assert.equal(store.getState().history[0].starred, true);
  // 存储里也是加过星的，重开应用还在。
  const fromStorage = await storage.loadStarredHistory();
  assert.deepEqual(fromStorage.map((entry) => entry.id), ["a"]);

  const unstarred = await store.getState().toggleHistoryStar("a");
  assert.equal(unstarred, false);
  assert.equal(store.getState().history[0].starred, false);
  assert.deepEqual(await storage.loadStarredHistory(), []);
});

test("星标同步到画布、对比图和详情里的同一条记录", async () => {
  const item = record("a", 1000, { savedPath: "C:/out/images/a.png" });
  await storage.persistHistoryItem(item);
  store.setState({ history: [item], currentImage: { ...item }, compareB: { ...item }, resultDetail: { ...item } });

  await store.getState().toggleHistoryStar("a");
  assert.equal(store.getState().currentImage.starred, true);
  assert.equal(store.getState().compareB.starred, true);
  assert.equal(store.getState().resultDetail.starred, true);
});

test("不认识的 id 不做任何事", async () => {
  store.setState({ history: [record("a", 1000)] });
  assert.equal(await store.getState().toggleHistoryStar("nope"), false);
  assert.equal(store.getState().history[0].starred, undefined);
});

// --- 批量删除 -----------------------------------------------------------

test("批量删除记录，默认不动图片文件", async () => {
  const items = [
    record("a", 3000, { savedPath: "C:/out/images/a.png" }),
    record("b", 2000, { savedPath: "C:/out/images/b.png" }),
    record("c", 1000, { savedPath: "C:/out/images/c.png" }),
  ];
  for (const item of items) await storage.persistHistoryItem(item);
  store.setState({ history: items });

  const outcome = await store.getState().deleteHistoryItems(["a", "c"]);
  assert.equal(outcome.removed, 2);
  assert.equal(outcome.trashed, 0);
  assert.deepEqual(outcome.trashFailures, []);
  assert.deepEqual(store.getState().history.map((entry) => entry.id), ["b"]);
  // 存储里也删了。
  assert.deepEqual((await storage.loadAllHistory()).map((entry) => entry.id), ["b"]);
  // 没要求移回收站就一次都不调。
  assert.deepEqual(trashCalls, []);
});

test("勾了「同时把原图移到回收站」才去移，只带有文件的那些", async () => {
  const items = [
    record("a", 3000, { savedPath: "C:/out/images/a.png" }),
    record("b", 2000, { savedPath: "memory://b" }),
    record("c", 1000),
  ];
  for (const item of items) await storage.persistHistoryItem(item);
  store.setState({ history: items });

  const outcome = await store.getState().deleteHistoryItems(["a", "b", "c"], { moveFilesToTrash: true });
  assert.equal(outcome.removed, 3);
  assert.equal(outcome.trashed, 1);
  // 只有真有文件的那张进了回收站；memory:// 和没有文件的都不传。
  assert.deepEqual(trashCalls, [["C:/out/images/a.png"]]);
  assert.deepEqual(store.getState().history, []);
});

test("回收站失败逐个报告，记录照样删掉", async () => {
  const items = [
    record("a", 2000, { savedPath: "C:/out/images/a.png" }),
    record("b", 1000, { savedPath: "C:/out/images/b.png" }),
  ];
  for (const item of items) await storage.persistHistoryItem(item);
  store.setState({ history: items });
  trashFailures.set("C:/out/images/b.png", "文件正被占用");

  const outcome = await store.getState().deleteHistoryItems(["a", "b"], { moveFilesToTrash: true });
  assert.equal(outcome.removed, 2);
  assert.equal(outcome.trashed, 1);
  assert.equal(outcome.trashFailures.length, 1);
  assert.match(outcome.trashFailures[0], /b\.png/);
  assert.match(outcome.trashFailures[0], /文件正被占用/);
  // 关键：移不动也不影响删记录。
  assert.deepEqual(store.getState().history, []);
  assert.deepEqual(await storage.loadAllHistory(), []);
});

test("批量删除会清掉画布和对比图里被删的那条", async () => {
  const items = [record("a", 2000, { savedPath: "C:/out/images/a.png" }), record("b", 1000)];
  for (const item of items) await storage.persistHistoryItem(item);
  store.setState({ history: items, currentImage: { ...items[0] }, compareB: { ...items[1] } });

  await store.getState().deleteHistoryItems(["a", "b"]);
  assert.equal(store.getState().currentImage, null);
  assert.equal(store.getState().compareB, null);
});

test("空清单什么都不做", async () => {
  store.setState({ history: [record("a", 1000)] });
  const outcome = await store.getState().deleteHistoryItems([]);
  assert.deepEqual(outcome, { removed: 0, trashed: 0, trashFailures: [] });
  assert.equal(store.getState().history.length, 1);
});

// --- 导入时读回生成参数 --------------------------------------------------

// 一个带着参数的 PNG：拖进来的文件。
function pngFile(params, name = "cat.png") {
  const bytes = buildEmbeddedPNG(params);
  return {
    name,
    type: "image/png",
    size: bytes.length,
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
}

function plainPNGFile(name = "plain.png") {
  const bytes = buildEmbeddedPNG(null);
  return {
    name,
    type: "image/png",
    size: bytes.length,
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
}

test("拖进带参数的图：出现还原按钮，点了参数才生效", async () => {
  await store.getState().importImageFile(pngFile({
    v: 1, mode: "generate", prompt: "一只赛博猫", negativePrompt: "模糊",
    size: "1536x1024", quality: "high", seed: 7, outputFormat: "png", model: "gpt-image-1",
  }));
  await waitFor(() => findToast(/带着生成参数/), "参数提示");

  const toast = findToast(/带着生成参数/);
  assert.ok(toast.action, "应该有一个按钮");
  assert.equal(toast.action.label, "还原参数");
  // 点之前参数没变。
  assert.equal(store.getState().prompt, "");

  toast.action.onClick();
  const state = store.getState();
  assert.equal(state.prompt, "一只赛博猫");
  assert.equal(state.negativePrompt, "模糊");
  assert.equal(state.size, "1536x1024");
  assert.equal(state.quality, "high");
  assert.equal(state.seed, 7);
  assert.equal(state.outputFormat, "png");
  // 刚拖进来的图还在输入框里，模式也没被切走。
  assert.equal(state.sources.length, 1);
  assert.equal(state.mode, "edit");
  assert.ok(toastTexts().some((text) => /已还原/.test(text)));
});

test("图里是文生图参数也不清掉刚放进去的图", async () => {
  await store.getState().importImageFile(pngFile({ v: 1, mode: "generate", prompt: "风景", size: "auto" }));
  await waitFor(() => findToast(/带着生成参数/), "参数提示");
  const before = store.getState().sources.length;
  findToast(/带着生成参数/).action.onClick();

  const state = store.getState();
  assert.equal(state.prompt, "风景");
  // 关键：图还在，模式还是图生图。
  assert.equal(state.sources.length, before);
  assert.equal(state.mode, "edit");
});

test("模型不一样时提示里说一句，但不自动切模型", async () => {
  store.setState({ imageModelID: "nano-banana" });
  await store.getState().importImageFile(pngFile({ v: 1, mode: "generate", prompt: "猫", model: "gpt-image-1" }));
  await waitFor(() => findToast(/带着生成参数/), "参数提示");

  const toast = findToast(/带着生成参数/);
  assert.match(toast.text, /gpt-image-1/);
  toast.action.onClick();
  // 模型没被改掉。
  assert.equal(store.getState().imageModelID, "nano-banana");
});

test("不带参数的图不弹提示", async () => {
  await store.getState().importImageFile(plainPNGFile());
  // 等导入真的完成（图进了输入框）。
  await waitFor(() => store.getState().sources.length === 1, "导入完成");
  await delay(30);
  assert.equal(findToast(/带着生成参数/), undefined);
});

test("对话框选图也会读回参数", async () => {
  const bytes = buildEmbeddedPNG({ v: 1, mode: "generate", prompt: "选出来的猫", seed: 9 });
  const b64 = Buffer.from(bytes).toString("base64");
  const path = "C:/data/imports/picked.png";
  fileBytes.set(path, b64);
  service.OpenImageDialog = async () => ({ path, name: "picked.png", size: bytes.length });

  await store.getState().selectSourceImage();
  await waitFor(() => findToast(/带着生成参数/), "参数提示");
  findToast(/带着生成参数/).action.onClick();
  assert.equal(store.getState().prompt, "选出来的猫");
  assert.equal(store.getState().seed, 9);
});

// --- 写入参数的开关 -----------------------------------------------------

test("写入参数的开关默认关闭，改了能存住", () => {
  assert.equal(store.getState().embedImageParams, false);
  store.getState().setEmbedImageParams(true);
  assert.equal(store.getState().embedImageParams, true);
  // 存进 gptcodex.* 的键，settingsMirror 会同步到宿主数据库。
  assert.equal(preferences.get("gptcodex.embedImageParams"), "1");
  store.getState().setEmbedImageParams(false);
  assert.equal(preferences.has("gptcodex.embedImageParams"), false);
});
