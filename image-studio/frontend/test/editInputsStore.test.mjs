import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import "fake-indexeddb/auto";

// 图生图输入这一块（标注说明图、参考图分工、参考图拼板）跑真实 store，只把原生
// 服务 window.go.backend.Service 和画布换成假的。
const output = await mkdtemp(`${tmpdir()}/image-studio-edit-inputs-test-`);
await build({
  stdin: {
    contents: `export { useStudioStore } from "./src/state/studioStore.ts";
      export { emitLocalEvent } from "./src/platform/runtime/hostEvents.ts";
      export * as storage from "./src/lib/storage.ts";
      export { prepareAnnotationGuide } from "./src/state/studioStore.editInputs.ts";
      export { resolveSourceDataURLs } from "./src/platform/runtime/remote-kernel/common.ts";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
  },
  outfile: `${output}/store.mjs`, bundle: true, format: "esm", platform: "node",
  define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: "windows", PACKAGE_VERSION: "test" }) },
});

// 一张真能解析出尺寸的 PNG 头：前 24 字节就够 getImageDimensionsFromBase64 读。
function pngHeaderB64(width, height) {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes.toString("base64");
}
const CANVAS_PNG = pngHeaderB64(1024, 768);
const REF_PNG = pngHeaderB64(600, 900);

const preferences = new Map([["gptcodex.starPrompted", "1"]]);
globalThis.localStorage = {
  getItem: (key) => preferences.get(key) ?? null,
  setItem: (key, value) => preferences.set(key, String(value)),
  removeItem: (key) => preferences.delete(key),
};

// 假画布：记下画了什么，好确认标注真的画上去了。canvasBroken 时装成没有画布，
// 走「画不出说明图」那条退路。
let canvasBroken = false;
const drawn = [];
function fakeCanvas() {
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => (canvasBroken ? null : context),
    toDataURL: () => `data:image/png;base64,${CANVAS_PNG}`,
  };
  const context = {
    canvas,
    set font(value) { drawn.push(`font:${value}`); },
    set strokeStyle(value) { drawn.push(`stroke:${value}`); },
    set fillStyle(value) { drawn.push(`fill:${value}`); },
    set lineWidth(value) { drawn.push(`lineWidth:${value}`); },
    set lineCap(_value) {}, set lineJoin(_value) {},
    set textBaseline(_value) {}, set textAlign(_value) {},
    drawImage: (_image, x, y, w, h) => drawn.push(`drawImage:${x},${y},${w},${h}`),
    strokeRect: (x, y, w, h) => drawn.push(`strokeRect:${x},${y},${w},${h}`),
    fillRect: (x, y, w, h) => drawn.push(`fillRect:${x},${y},${w},${h}`),
    beginPath: () => drawn.push("beginPath"),
    closePath: () => drawn.push("closePath"),
    moveTo: (x, y) => drawn.push(`moveTo:${Math.round(x)},${Math.round(y)}`),
    lineTo: (x, y) => drawn.push(`lineTo:${Math.round(x)},${Math.round(y)}`),
    quadraticCurveTo: () => drawn.push("quadraticCurveTo"),
    stroke: () => drawn.push("stroke"),
    fill: () => drawn.push("fill"),
    strokeText: (text) => drawn.push(`strokeText:${text}`),
    fillText: (text) => drawn.push(`fillText:${text}`),
  };
  return canvas;
}
globalThis.document = {
  visibilityState: "hidden",
  querySelector: () => null,
  createElement: (tag) => {
    if (tag !== "canvas") return {};
    if (canvasBroken) return { getContext: () => null, toDataURL: () => "" };
    return fakeCanvas();
  },
};
globalThis.Image = class {
  constructor() {
    this.naturalWidth = 1024;
    this.naturalHeight = 768;
    setTimeout(() => this.onload?.(), 0);
  }
  set src(_value) {}
};
globalThis.Audio = class { currentTime = 0; play() { return Promise.resolve(); } };
globalThis.Notification = class {
  static permission = "denied";
  constructor() {}
};

const requests = [];
const timers = new Set();
let emitLocalEvent;
let importFailure = "";
let importCount = 0;
function startJob(options) {
  requests.push(options);
  const timer = setTimeout(() => {
    timers.delete(timer);
    emitLocalEvent(`result:${options.requestedJobId}`, {
      mode: options.mode === "edit" ? "edit" : "generate",
      // 内核回的是真正发出去的提示词，历史记录存的就是它。
      prompt: options.prompt,
      outputFormat: "png",
      savedPath: `/tmp/out-${options.requestedJobId}.png`,
    });
  }, 8);
  timers.add(timer);
  return { jobId: options.requestedJobId };
}
globalThis.window = { runtime: {}, go: { backend: { Service: {
  Generate: startJob,
  Edit: startJob,
  Cancel(jobId) { emitLocalEvent(`error:${jobId}`, { message: "context canceled" }); },
  async GetStoredAPIKey() { return ""; },
  async ImportImageFromB64(_b64, name) {
    importCount += 1;
    if (importFailure) throw new Error(importFailure);
    return { path: `/data/imports/${importCount}-${name}` };
  },
  async RegisterImportedImageAsset(path) { return { savedPath: path }; },
  async ReadImageAsBase64(path) {
    if (path.includes("unreadable")) throw new Error("文件不存在");
    return CANVAS_PNG;
  },
} } } };

const bundle = await import(pathToFileURL(`${output}/store.mjs`));
const { useStudioStore: store, storage, prepareAnnotationGuide, resolveSourceDataURLs } = bundle;
emitLocalEvent = bundle.emitLocalEvent;
const baseline = store.getState();

const canvasImage = {
  id: "canvas-1",
  prompt: "(导入)canvas.png",
  mode: "edit",
  size: "1024x768",
  quality: "medium",
  createdAt: 1,
  savedPath: "/data/imports/canvas.png",
  imageB64: CANVAS_PNG,
};

test.beforeEach(async () => {
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  requests.length = 0;
  drawn.length = 0;
  canvasBroken = false;
  importFailure = "";
  importCount = 0;
  await storage.clearHistoryStorage();
  store.setState({
    ...baseline, history: [], batchResults: [], toasts: [], runningJobs: [], runningJobMeta: {},
    apiKey: "fixture-key", baseURL: "https://fixture.invalid", prompt: "把袖子改长", apiMode: "images",
    imageModelID: "gpt-image-1", mode: "edit", batchCount: 1, savePromptSuppressed: true,
    completionSound: { enabled: false, mode: "default", customName: "", customDataURL: "" },
    completionNotification: { enabled: false },
    pushToast(text, kind, ttl, action) {
      store.setState((state) => ({ toasts: [...state.toasts, { id: `toast-${state.toasts.length}`, text, kind, action }] }));
    },
  });
});
test.after(async () => {
  for (const timer of timers) clearTimeout(timer);
  await rm(output, { recursive: true, force: true });
});
async function waitFor(check) {
  const deadline = Date.now() + 4000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`store did not settle: ${store.getState().errorMessage}`);
    await delay(5);
  }
}

const annotations = [
  { id: "a1", kind: "rect", x: 100, y: 80, width: 200, height: 150, color: "#ff4d4d" },
  { id: "a2", kind: "arrow", x: 400, y: 300, width: 120, height: 90, color: "#00c8ff" },
  { id: "a3", kind: "text", x: 150, y: 500, text: "换成夜景", color: "#ffd400" },
  { id: "a4", kind: "freehand", points: [10, 20, 30, 40, 50, 60], color: "#7bd400" },
];

test("annotations ride along as a second guide image and the prompt explains both", async () => {
  store.setState({
    annotations,
    currentImage: canvasImage,
    sources: [
      { path: "/data/imports/canvas.png", name: "canvas.png", size: 0, imageB64: CANVAS_PNG },
      { path: "/data/imports/ref.png", name: "ref.png", size: 0, imageB64: REF_PNG },
    ],
  });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && store.getState().history.length === 1);

  // 原图第 1 张，说明图第 2 张，其余参考图往后挪。
  const [imagePaths] = requests.map((request) => request.imagePaths);
  assert.equal(imagePaths.length, 3);
  assert.equal(imagePaths[0], "/data/imports/canvas.png");
  assert.match(imagePaths[1], /标注说明-1024x768\.png$/);
  assert.equal(imagePaths[2], "/data/imports/ref.png");

  // 说明图是在原图分辨率上画的，四种标注都画了出来。
  assert.ok(drawn.includes("drawImage:0,0,1024,768"), drawn.join(" | "));
  assert.ok(drawn.includes("strokeRect:100,80,200,150"));
  assert.ok(drawn.includes("moveTo:400,300") && drawn.includes("lineTo:520,390"));
  assert.ok(drawn.includes("fillText:换成夜景") && drawn.includes("strokeText:换成夜景"));
  assert.ok(drawn.includes("moveTo:10,20") && drawn.includes("lineTo:50,60"));
  // 线宽按 768 的短边算，不是画布上那个固定 3px。
  assert.ok(drawn.includes("lineWidth:4"), drawn.filter((entry) => entry.startsWith("lineWidth")).join(","));

  // 提示词说清两张图各是什么、不要把标注画进结果，并列出标注里的文字。
  const { prompt } = requests[0];
  assert.match(prompt, /^把袖子改长\n/);
  assert.match(prompt, /第 1 张是要修改的原图/);
  assert.match(prompt, /第 2 张是同一张图加了标注的说明图/);
  assert.match(prompt, /不要出现任何标注框、箭头、线条或标注文字/);
  assert.match(prompt, /标注里的文字：「换成夜景」/);
  // 旧的方位句换掉了。
  assert.ok(!prompt.includes("请重点关注第 1 张参考图"));

  // 历史记录存的是真正发出去的提示词和全部源图，「用这组参数重新生成」才能复现。
  const [item] = store.getState().history;
  assert.equal(item.prompt, prompt);
  assert.deepEqual(item.sourcePaths, imagePaths);
  const [stored] = await storage.loadAllHistory();
  assert.deepEqual(stored.sourcePaths, imagePaths);
  // 出图后画布上的标注清掉了，不会下一次又发一张。
  assert.deepEqual(store.getState().annotations, []);
});

test("the guide image carries its own pixels, so remote kernels can send it", async () => {
  const guide = await prepareAnnotationGuide({
    annotations,
    dimensions: { w: 1024, h: 768 },
    sourceB64: CANVAS_PNG,
  });
  assert.ok(guide);
  // 安卓和浏览器预览只认图片数据，不按路径读图。
  assert.ok(guide.imageB64);
  assert.ok(guide.imageBlob?.size > 0);
  assert.equal(guide.size, guide.imageBlob.size);
  assert.deepEqual(
    await resolveSourceDataURLs([guide], { imagePaths: [] }),
    [`data:image/png;base64,${CANVAS_PNG}`],
  );
});

test("a guide that cannot be drawn falls back to the text-only hint and says so", async () => {
  canvasBroken = true;
  store.setState({
    annotations,
    currentImage: canvasImage,
    sources: [{ path: "/data/imports/canvas.png", name: "canvas.png", size: 0, imageB64: CANVAS_PNG }],
  });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 1);

  // 只发原图，没有第 2 张。
  assert.deepEqual(requests[0].imagePaths, ["/data/imports/canvas.png"]);
  // 提示词退回原来那句粗略方位（旧函数的说法是「上左部」，没动它）。
  assert.match(requests[0].prompt, /请重点关注第 1 张参考图的上左部标注区域/);
  assert.ok(!requests[0].prompt.includes("第 2 张是同一张图"));
  assert.ok(
    store.getState().toasts.some((toast) => toast.kind === "warn" && /画不出标注说明图/.test(toast.text)),
    JSON.stringify(store.getState().toasts),
  );
});

test("a guide the host cannot save still goes out as an in-memory image", async () => {
  // 原生导入失败时 host 会退回 memory:// 的虚拟图，图还在，照样发得出去。
  importFailure = "磁盘满了";
  store.setState({
    annotations: [annotations[0]],
    currentImage: canvasImage,
    sources: [{ path: "/data/imports/canvas.png", name: "canvas.png", size: 0, imageB64: CANVAS_PNG }],
  });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 1);
  const { imagePaths, prompt } = requests[0];
  assert.equal(imagePaths.length, 2);
  assert.equal(imagePaths[0], "/data/imports/canvas.png");
  assert.match(imagePaths[1], /^memory:\/\/.*标注说明-1024x768\.png$/);
  // 说明图还在，提示词就还是说明图那套说法。
  assert.match(prompt, /第 2 张是同一张图加了标注的说明图/);
  assert.ok(!store.getState().toasts.some((toast) => /画不出标注说明图/.test(toast.text)));
});

test("reference roles are numbered by the order the images actually go out", async () => {
  store.setState({
    annotations: [],
    currentImage: null,
    sources: [
      { path: "/a.png", name: "a.png", size: 0, imageB64: CANVAS_PNG },
      { path: "/b.png", name: "b.png", size: 0, imageB64: REF_PNG, role: "style" },
      { path: "/c.png", name: "c.png", size: 0, imageB64: REF_PNG, role: "composition" },
    ],
  });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 1);
  const { prompt } = requests[0];
  assert.match(prompt, /参考图分工：第 2 张只学画风、笔触和色调[^；]*；第 3 张只学构图、取景和姿势/);
  assert.ok(prompt.startsWith("把袖子改长"));

  // 插了标注说明图以后，后面的参考图编号整体往后挪一位。
  store.setState({
    annotations: [annotations[0]],
    currentImage: canvasImage,
    sources: [
      { path: "/data/imports/canvas.png", name: "canvas.png", size: 0, imageB64: CANVAS_PNG },
      { path: "/b.png", name: "b.png", size: 0, imageB64: REF_PNG, role: "style" },
      { path: "/c.png", name: "c.png", size: 0, imageB64: REF_PNG, role: "composition" },
    ],
  });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 2);
  const shifted = requests[1];
  assert.equal(shifted.imagePaths.length, 4);
  assert.match(shifted.imagePaths[1], /标注说明/);
  assert.match(shifted.prompt, /第 3 张只学画风/);
  assert.match(shifted.prompt, /第 4 张只学构图/);
  // 说明图自己不带分工。
  assert.ok(!shifted.prompt.includes("第 2 张只学"));
});

test("regenerating an annotated record replays the same images and prompt", async () => {
  store.setState({
    annotations,
    currentImage: canvasImage,
    sources: [
      { path: "/data/imports/canvas.png", name: "canvas.png", size: 0, imageB64: CANVAS_PNG },
      { path: "/data/imports/ref.png", name: "ref.png", size: 0, imageB64: REF_PNG, role: "style" },
    ],
  });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && store.getState().history.length === 1);
  const first = requests[0];
  // 说明图和分工说明都进了这一次的请求。
  assert.match(first.imagePaths[1], /标注说明/);
  assert.match(first.prompt, /第 3 张只学画风/);

  // 出图后标注清空了，不会再拦着重新生成，也不会又画一张说明图。
  const [record] = store.getState().history;
  await store.getState().regenerateFromHistory(record);
  await waitFor(() => !store.getState().isRunning && requests.length === 2);
  const again = requests[1];
  // 原样复现：同样三张图、同样的提示词，没有多出一张说明图，也没有把说明重复拼一遍。
  assert.deepEqual(again.imagePaths, first.imagePaths);
  assert.equal(again.prompt, first.prompt);
  assert.equal((again.prompt.match(/第 2 张是同一张图/g) ?? []).length, 1);
  assert.equal((again.prompt.match(/参考图分工/g) ?? []).length, 1);
});

test("roles stay off the source image and can be cleared", () => {  store.setState({
    sources: [
      { path: "/a.png", name: "a.png", size: 0 },
      { path: "/b.png", name: "b.png", size: 0 },
    ],
  });
  // 第 1 张是要改的原图，不设分工。
  store.getState().setSourceRole(0, "style");
  assert.equal(store.getState().sources[0].role, undefined);

  store.getState().setSourceRole(1, "lighting");
  assert.equal(store.getState().sources[1].role, "lighting");
  // 不认识的值当没设。
  store.getState().setSourceRole(1, "nonsense");
  assert.equal(store.getState().sources[1].role, undefined);

  store.getState().setSourceRole(1, "object");
  assert.equal(store.getState().sources[1].role, "object");
  // 「不指定」把分工清掉，字段也不留。
  store.getState().setSourceRole(1, null);
  assert.ok(!("role" in store.getState().sources[1]));
  // 越界不会炸。
  store.getState().setSourceRole(9, "style");
  assert.equal(store.getState().sources.length, 2);
});

test("roles follow the workspace when tabs are switched", () => {
  store.getState().newWorkspace("板一");
  store.setState({
    mode: "edit",
    sources: [
      { path: "/a.png", name: "a.png", size: 0 },
      { path: "/b.png", name: "b.png", size: 0 },
    ],
  });
  store.getState().setSourceRole(1, "style");
  const first = store.getState().activeWorkspaceId;

  store.getState().newWorkspace("板二");
  assert.deepEqual(store.getState().sources, []);

  store.getState().switchWorkspace(first);
  assert.equal(store.getState().sources[1].role, "style");
});

test("a reference board replaces the composer images and carries its own pixels", async () => {
  store.setState({
    sources: [
      { path: "/a.png", name: "a.png", size: 0, imageB64: CANVAS_PNG },
      { path: "/b.png", name: "b.png", size: 0, imageB64: REF_PNG },
      { path: "/c.png", name: "c.png", size: 0, imageB64: REF_PNG },
    ],
    maskDataURL: "data:image/png;base64,AAAA",
    maskTargetPath: "/a.png",
  });
  assert.equal(await store.getState().buildReferenceBoard(), true);

  // 输入框里只留这一张参考板。
  const { sources } = store.getState();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].name, "参考板-A-C.png");
  assert.match(sources[0].path, /参考板-A-C\.png$/);
  // 远程内核拿得到图：带着 imageB64 / imageBlob。
  assert.ok(sources[0].imageB64);
  assert.ok(sources[0].imageBlob?.size > 0);
  assert.deepEqual(
    await resolveSourceDataURLs(sources, { imagePaths: [] }),
    [`data:image/png;base64,${CANVAS_PNG}`],
  );
  // 三张排成一行，每格都画了字母角标。格子是 floor(2048/3)=682，整板 2046×682。
  assert.ok(drawn.includes("fillText:A") && drawn.includes("fillText:B") && drawn.includes("fillText:C"));
  assert.ok(drawn.includes("fillRect:0,0,2046,682"), drawn.filter((entry) => entry.startsWith("fillRect")).join(","));
  // 板子尺寸和原来的图没关系，蒙版清掉。
  assert.equal(store.getState().maskDataURL, null);
  assert.equal(store.getState().maskTargetPath, null);
  assert.equal(store.getState().mode, "edit");
  assert.ok(store.getState().toasts.some((toast) => toast.kind === "success" && /A 到 C/.test(toast.text)));
  assert.equal(store.getState().referenceBoardBusy, false);
});

test("a board needs at least two images and uses at most nine", async () => {
  store.setState({ sources: [{ path: "/a.png", name: "a.png", size: 0, imageB64: CANVAS_PNG }] });
  assert.equal(await store.getState().buildReferenceBoard(), false);
  assert.equal(store.getState().sources.length, 1);
  assert.ok(store.getState().toasts.some((toast) => /至少要 2 张图/.test(toast.text)));

  store.setState({
    toasts: [],
    sources: Array.from({ length: 11 }, (_, index) => ({
      path: `/img-${index}.png`, name: `img-${index}.png`, size: 0, imageB64: REF_PNG,
    })),
  });
  assert.equal(await store.getState().buildReferenceBoard(), true);
  assert.equal(store.getState().sources.length, 1);
  assert.equal(store.getState().sources[0].name, "参考板-A-I.png");
  assert.ok(store.getState().toasts.some((toast) => /多出的 2 张没放进去/.test(toast.text)));
});

test("a board stops before replacing anything when an image cannot be read", async () => {
  const before = [
    { path: "/data/unreadable.png", name: "unreadable.png", size: 0 },
    { path: "/b.png", name: "b.png", size: 0, imageB64: REF_PNG },
  ];
  store.setState({ sources: before });
  assert.equal(await store.getState().buildReferenceBoard(), false);
  // 输入框原样不动。
  assert.equal(store.getState().sources, before);
  assert.ok(store.getState().toasts.some((toast) => toast.kind === "warn" && /读不出来/.test(toast.text)));
  assert.equal(store.getState().referenceBoardBusy, false);
});
