import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import "fake-indexeddb/auto";

// Exercise the real store and runtime event wiring, resolving the same TS
// imports as the application build. Only the native service is a fixture.
const output = await mkdtemp(`${tmpdir()}/image-studio-store-test-`);
await build({
  stdin: {
    contents: `export { useStudioStore } from "./src/state/studioStore.ts";
      export { emitLocalEvent } from "./src/platform/runtime/hostEvents.ts";
      export * as storage from "./src/lib/storage.ts";
      export * as runStore from "./src/lib/upstreamRunStore.ts";
      export { resolveSourceDataURLs } from "./src/platform/runtime/remote-kernel/common.ts";`,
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
const sounds = [];
const notifications = [];
globalThis.Audio = class {
  currentTime = 0;
  play() { sounds.push("played"); return Promise.resolve(); }
};
globalThis.Notification = class {
  static permission = "granted";
  constructor(title, options) { notifications.push({ title, ...options }); }
};

let mode = "success";
let active = 0;
let peak = 0;
const requests = [];
const timers = new Set();
let emitLocalEvent;
function startJob(options) {
  requests.push(options);
  if (mode === "submit-error") throw new Error("service unavailable");
  active += 1;
  peak = Math.max(peak, active);
  if (mode === "retry-then-success") {
    // The log lines the Go client writes around an automatic retry.
    const log = (line) => emitLocalEvent(`log:${options.requestedJobId}`, line);
    log("[Images API] 第 1/3 次请求...");
    log('上游返回 HTTP 503: {"error":{"message":"busy","type":"server_error"}}');
    log("5 秒后自动重试...");
    log("[Images API] 第 2/3 次请求...");
  }
  if (mode !== "hold") {
    const timer = setTimeout(() => {
      timers.delete(timer);
      active -= 1;
      if (mode === "error") {
        emitLocalEvent(`error:${options.requestedJobId}`, { message: "HTTP 503" });
      } else {
        emitLocalEvent(`result:${options.requestedJobId}`, {
          mode: options.mode === "edit" ? "edit" : "generate", prompt: options.prompt, outputFormat: "png", imageB64: "AQID",
          savedPath: `/tmp/fixture-${options.requestedJobId}.png`,
        });
      }
    }, 8);
    timers.add(timer);
  }
  return { jobId: options.requestedJobId };
}
let probeError = "";
// The credential store: profile:<id> → key.
const storedKeys = new Map();
globalThis.window = { runtime: {}, go: { backend: { Service: {
  Generate: startJob, Edit: startJob,
  Cancel(jobId) { emitLocalEvent(`error:${jobId}`, { message: "context canceled" }); },
  async ProbeUpstream() { throw new Error(probeError); },
  async GetStoredAPIKey(user) { return storedKeys.get(user) ?? ""; },
} } } };

const bundle = await import(pathToFileURL(`${output}/store.mjs`));
const { useStudioStore: store, storage, runStore, resolveSourceDataURLs } = bundle;
emitLocalEvent = bundle.emitLocalEvent;
const baseline = store.getState();
test.beforeEach(async () => {
  for (const timer of timers) clearTimeout(timer);
  timers.clear(); requests.length = 0; sounds.length = 0; notifications.length = 0;
  mode = "success"; active = 0; peak = 0;
  storedKeys.clear();
  await storage.clearHistoryStorage();
  await runStore.clearUpstreamRuns();
  store.setState({
    ...baseline, history: [], batchResults: [], toasts: [], runningJobs: [], runningJobMeta: {},
    apiKey: "fixture-key", baseURL: "https://fixture.invalid", prompt: "fixture prompt", apiMode: "images",
    imageModelID: "gpt-image-1", mode: "generate", batchCount: 1, savePromptSuppressed: true,
    completionSound: { enabled: true, mode: "default", customName: "", customDataURL: "" },
    completionNotification: { enabled: true },
    pushToast(text, kind, ttl, action) {
      store.setState((state) => ({ toasts: [...state.toasts, { id: `toast-${state.toasts.length}-${text}`, text, kind, action }] }));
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

test("the real loop queue completes every wave and persists every result", async () => {
  store.setState({ loopGeneration: { enabled: true, totalCount: 7, concurrency: 2, autoSave: false, autoSaveDir: "", livePreview: false } });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && store.getState().jobsCompleted === 7 && sounds.length === 1);
  assert.equal(requests.length, 7);
  assert.equal(peak, 2);
  assert.equal(store.getState().history.length, 7);
  assert.equal((await storage.loadAllHistory()).length, 7);
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].title, /已完成/);
  // 循环出图复用格子:格子数 = 并发路数,每一路只落在 0 / 1 两个格子里。
  const loopSlots = store.getState().runSlots[store.getState().activeWorkspaceId];
  assert.equal(loopSlots.count, 2);
  assert.deepEqual(loopSlots.failures, {});
  assert.ok(store.getState().history.every((item) => item.previewSlotIndex === 0 || item.previewSlotIndex === 1));
});

test("concurrent generation failures alert once and settle the real counters", async () => {
  mode = "error";
  store.setState({ batchCount: 3 });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning);
  assert.equal(store.getState().jobsCompleted, 3);
  assert.equal(requests.length, 3);
  assert.equal(sounds.length, 1);
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].title, /生成失败/);
  // The toast and the notification name the cause and what to do; the slots
  // keep the raw text for the tooltip and the raw view.
  assert.match(notifications[0].body, /^上游暂时不可用（HTTP 503）\n.*稍后再试/);
  const errorToasts = store.getState().toasts.filter((toast) => toast.kind === "error");
  assert.equal(errorToasts.length, 1);
  assert.equal(errorToasts[0].text, "生成失败:上游暂时不可用（HTTP 503）");
  // 三路全失败:格子数保持 3,每格记一条原因,网格照样是三格。
  const failedSlots = store.getState().runSlots[store.getState().activeWorkspaceId];
  assert.equal(failedSlots.count, 3);
  assert.deepEqual(failedSlots.failures, { 0: "HTTP 503", 1: "HTTP 503", 2: "HTTP 503" });
});

test("submission rejection counts each failed job exactly once", async () => {
  mode = "submit-error";
  store.setState({ batchCount: 3 });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning);
  assert.equal(store.getState().jobsCompleted, 3);
  assert.equal(requests.length, 3);
  assert.equal(store.getState().jobsTotal, 0);
  assert.equal(sounds.length, 1);
  assert.equal(notifications.length, 1);
  const rejectedSlots = store.getState().runSlots[store.getState().activeWorkspaceId];
  assert.equal(Object.keys(rejectedSlots.failures).length, 3);
  assert.match(rejectedSlots.failures[0], /提交失败/);
});

test("user cancellation through the real native event route stays silent", async () => {
  mode = "hold";
  store.setState({ batchCount: 3 });
  await store.getState().submit();
  await store.getState().cancel();
  assert.equal(requests.length, 3);
  assert.equal(store.getState().isRunning, false);
  assert.equal(sounds.length, 0);
  assert.equal(notifications.length, 0);
  // 主动取消不算失败:格子上不留「生成失败」。
  assert.deepEqual(store.getState().runSlots[store.getState().activeWorkspaceId].failures, {});
});

test("each job records the requests it sent upstream, retries included", async () => {
  mode = "retry-then-success";
  store.setState({
    profiles: [{ id: "p-fixture", name: "测试渠道", baseURL: "https://fixture.invalid", provider: "openai", apiMode: "images", imageModelID: "gpt-image-2" }],
    activeProfileId: "p-fixture",
    imageModelID: "gpt-image-2",
    size: "2048x2048",
  });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning);
  assert.equal(requests[0].size, "2048x2048");
  let runs = [];
  for (let i = 0; i < 100 && runs.length < 2; i++) {
    runs = await runStore.loadUpstreamRuns(0);
    if (runs.length < 2) await delay(10);
  }
  runs.reverse();
  assert.deepEqual(
    runs.map((run) => [run.attempt, run.outcome, run.errorKind ?? "", run.status ?? 0]),
    [[1, "failure", "server_error", 503], [2, "success", "", 0]],
  );
  for (const run of runs) {
    assert.equal(run.jobId, requests[0].requestedJobId);
    assert.equal(run.profileId, "p-fixture");
    assert.equal(run.profileName, "测试渠道");
    assert.equal(run.host, "fixture.invalid");
    assert.equal(run.model, "gpt-image-2");
    assert.equal(run.apiMode, "images");
    assert.equal(run.mode, "generate");
    assert.equal(run.tier, "2K");
  }
});

test("a failed connection test names the cause and keeps the raw error one click away", async () => {
  probeError = "上游 /v1/models 返回 401: Invalid API key";
  await store.getState().testAPIKey();
  assert.equal(store.getState().isTestingKey, false);
  // The result replaces the "testing..." note.
  assert.deepEqual(store.getState().toasts.filter((toast) => toast.kind === "info"), []);
  const failures = store.getState().toasts.filter((toast) => toast.kind === "error");
  assert.equal(failures.length, 1);
  assert.match(failures[0].text, /^连接失败:API Key 无效（HTTP 401）。上游拒绝了这个 Key/);
  assert.equal(failures[0].action.label, "原始报错");
  failures[0].action.onClick();
  assert.deepEqual(store.getState().rawErrorView, { text: "上游 /v1/models 返回 401: Invalid API key" });
  store.getState().closeRawError();
  assert.equal(store.getState().rawErrorView, null);
});

test("a connection error nobody recognizes is shown as it came", async () => {
  probeError = "something odd happened";
  await store.getState().testAPIKey();
  const failures = store.getState().toasts.filter((toast) => toast.kind === "error");
  assert.deepEqual(failures.map((toast) => [toast.text, toast.action]), [["连接失败:something odd happened", undefined]]);
});

const compareProfiles = [
  {
    id: "a", name: "渠道A", provider: "openai", apiMode: "images", requestPolicy: "openai",
    customHeaders: [{ name: "X-Relay", value: "demo-a" }],
    baseURL: "https://a.invalid", textModelID: "", imageModelID: "gpt-image-1", reasoningEffort: "xhigh",
    concurrencyLimit: 0, createdAt: 1, fallbackProfileId: "b",
  },
  {
    id: "b", name: "渠道B", provider: "openai", apiMode: "images", requestPolicy: "openai",
    customHeaders: [{ name: "X-Relay", value: "demo-b" }],
    baseURL: "https://b.invalid", textModelID: "", imageModelID: "gpt-image-2", reasoningEffort: "xhigh",
    concurrencyLimit: 0, createdAt: 2,
  },
];

test("a compare run sends the prompt to every picked channel with its own upstream and no fallback", async () => {
  storedKeys.set("profile:b", "key-b");
  store.setState({
    profiles: compareProfiles, activeProfileId: "a", apiKey: "key-a", baseURL: "https://a.invalid",
    imageModelID: "gpt-image-1", compareEnabled: true, compareProfileIds: ["b", "a"], batchCount: 2, seed: 100,
  });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && store.getState().history.length === 4);
  assert.deepEqual(
    requests.map((request) => `${request.baseURL} ${request.apiKey} ${request.imageModelID} ${request.fallbackProfile ? "fallback" : "-"}`).sort(),
    [
      "https://a.invalid key-a gpt-image-1 -",
      "https://a.invalid key-a gpt-image-1 -",
      "https://b.invalid key-b gpt-image-2 -",
      "https://b.invalid key-b gpt-image-2 -",
    ],
  );
  for (const req of requests) {
    assert.deepEqual(req.customHeaders, compareProfiles.find(p => p.baseURL === req.baseURL).customHeaders);
  }
  // One row per round, one column per channel, in the channel list's order.
  const slots = store.getState().runSlots[store.getState().activeWorkspaceId];
  assert.equal(slots.count, 4);
  assert.equal(slots.compare.profiles, 2);
  assert.deepEqual([0, 1, 2, 3].map((slot) => slots.compare.labels[slot].profileId), ["a", "b", "a", "b"]);
  assert.deepEqual(slots.compare.labels[1], { profileId: "b", name: "渠道B", model: "gpt-image-2" });
  // Every image knows its channel and lands in that channel's column.
  const history = store.getState().history;
  for (const item of history) {
    assert.equal(slots.compare.labels[item.previewSlotIndex].profileId, item.upstreamProfileId);
  }
  assert.deepEqual(history.map((item) => `${item.upstreamName} ${item.upstreamModel}`).sort(), [
    "渠道A gpt-image-1", "渠道A gpt-image-1", "渠道B gpt-image-2", "渠道B gpt-image-2",
  ]);
  // The same seed per round on both channels, so the channels are what differs.
  assert.deepEqual(requests.map((request) => `${request.baseURL} ${request.seed}`).sort(), [
    "https://a.invalid 100", "https://a.invalid 101", "https://b.invalid 100", "https://b.invalid 101",
  ]);
});

test("a compare run stops before sending when a picked channel has no key", async () => {
  store.setState({
    profiles: compareProfiles, activeProfileId: "a", apiKey: "key-a", baseURL: "https://a.invalid",
    compareEnabled: true, compareProfileIds: ["a", "b"],
  });
  await store.getState().submit();
  assert.equal(requests.length, 0);
  assert.equal(store.getState().isRunning, false);
  assert.match(store.getState().errorMessage, /「渠道B」还没有填 API Key/);
});

test("an ordinary run records which channel made the image", async () => {
  store.setState({ profiles: compareProfiles, activeProfileId: "a", apiKey: "key-a", baseURL: "https://a.invalid" });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && store.getState().history.length === 1);
  const [item] = store.getState().history;
  assert.deepEqual([item.upstreamProfileId, item.upstreamName, item.upstreamModel], ["a", "渠道A", "gpt-image-1"]);
  // Not a compare run: the grid carries no channel labels.
  assert.equal(store.getState().runSlots[store.getState().activeWorkspaceId].compare, undefined);
});

test("a scenario lands on the nearest ratio the model has and fills the prompt skeleton", async () => {
  store.setState({ apiMode: "images", imageModelID: "gpt-image-1", sources: [], currentImage: null });
  store.getState().applyScenario("storyboard");
  const state = store.getState();
  // 分镜是 16:9；gpt-image-1 没有 16:9，最接近的是 3:2，不能退回正方形。
  assert.equal(state.size, "1536x1024");
  assert.equal(state.mode, "edit");
  assert.equal(state.editAutoAspectResolution, "");
  assert.deepEqual(state.editKeep, ["person", "style"]);
  assert.match(state.prompt, /【剧情内容，一句话】/);
  assert.ok(state.toasts.some((toast) => /需要先添加图片/.test(toast.text)));
});

test("keep-unchanged constraints ride on edit prompts only", async () => {
  store.setState({ editKeep: ["product"], prompt: "换成木纹背景", mode: "generate" });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && store.getState().history.length === 1);
  assert.equal(requests[0].prompt, "换成木纹背景");

  store.setState({ mode: "edit", sources: [{ path: "/tmp/source.png", name: "source.png", size: 0 }] });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 2);
  assert.equal(requests[1].prompt, "换成木纹背景。保持商品不变：外形、比例、颜色、材质，以及包装上的文字和 Logo 都与原图一致。");
});

test("an edit result remembers every image it was made from, in request order", async () => {
  store.setState({
    mode: "edit",
    sources: [
      { path: "/tmp/source.png", name: "source.png", size: 0 },
      { path: "/tmp/ref-a.png", name: "ref-a.png", size: 0 },
      { path: "/tmp/ref-b.png", name: "ref-b.png", size: 0 },
    ],
  });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && store.getState().history.length === 1);
  const [item] = store.getState().history;
  assert.deepEqual(requests[0].imagePaths, ["/tmp/source.png", "/tmp/ref-a.png", "/tmp/ref-b.png"]);
  assert.deepEqual(item.sourcePaths, ["/tmp/source.png", "/tmp/ref-a.png", "/tmp/ref-b.png"]);
  assert.equal(item.parentId, "/tmp/source.png");
  // 落盘再读回来也还在。
  const [stored] = await storage.loadAllHistory();
  assert.deepEqual(stored.sourcePaths, item.sourcePaths);

  // 文生图不记。
  store.setState({ mode: "generate", sources: [] });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && store.getState().history.length === 2);
  assert.equal(store.getState().history[0].sourcePaths, undefined);
});

test("a record's images go back into the composer in order, skipping the ones that are gone", async () => {
  const service = window.go.backend.Service;
  service.RegisterImportedImageAsset = async (path) => {
    if (path.includes("gone")) throw new Error("文件不存在");
    if (path.includes("outside")) throw new Error("拒绝访问应用托管目录之外的文件:outside.png");
    return { savedPath: path, previewUrl: `/media/preview/${path.split("/").pop()}`, previewWidth: 96, previewHeight: 64 };
  };
  try {
    store.setState({ mode: "generate", sources: [{ path: "/tmp/old.png", name: "old.png", size: 0 }], size: "1024x1024" });
    const ok = await store.getState().useHistoryReferences({
      id: "h1", mode: "edit", prompt: "p", size: "auto", quality: "auto", createdAt: 1,
      sourcePaths: ["/data/imports/photo-1a2b3c4d5e6f.png", "/data/gone.png", "/data/images/b.png", "/elsewhere/outside.png"],
    });
    assert.equal(ok, true);
    const state = store.getState();
    assert.deepEqual(state.sources.map((source) => source.path), ["/data/imports/photo-1a2b3c4d5e6f.png", "/data/images/b.png"]);
    assert.equal(state.sources[0].name, "photo.png");
    assert.equal(state.sources[0].previewUrl, "/media/preview/photo-1a2b3c4d5e6f.png");
    assert.equal(state.mode, "edit");
    // 输入框里原来有图，尺寸不动。
    assert.equal(state.size, "1024x1024");
    assert.ok(state.toasts.some((toast) => toast.kind === "warn" && /已放回 2 张，另外 2 张用不了/.test(toast.text)));

    // 一张都用不了：输入框不动。
    const none = await store.getState().useHistoryReferences({
      id: "h2", mode: "edit", prompt: "p", size: "auto", quality: "auto", createdAt: 2, sourcePaths: ["/data/gone.png"],
    });
    assert.equal(none, false);
    assert.equal(store.getState().sources.length, 2);
    // 文生图记录没有可放回的。
    assert.equal(await store.getState().useHistoryReferences({ id: "h3", mode: "generate", prompt: "p", size: "auto", quality: "auto", createdAt: 3 }), false);
  } finally {
    delete service.RegisterImportedImageAsset;
  }
});

test("regenerating an edit record sends that record's own images, not the composer's", async () => {
  const service = window.go.backend.Service;
  service.RegisterImportedImageAsset = async (path) => {
    if (path.includes("gone")) throw new Error("文件不存在");
    return { savedPath: path, previewUrl: `/media/preview/${path.split("/").pop()}` };
  };
  try {
    store.setState({ mode: "generate", sources: [{ path: "/tmp/other.png", name: "other.png", size: 0 }], prompt: "别的提示词" });
    const record = {
      id: "r1", mode: "edit", prompt: "换成夜景", size: "1024x1024", quality: "medium", createdAt: 1,
      sourcePaths: ["/data/a.png", "/data/b.png"], parentId: "/data/a.png",
    };
    await store.getState().regenerateFromHistory(record);
    await waitFor(() => !store.getState().isRunning && requests.length === 1);
    assert.deepEqual(requests[0].imagePaths, ["/data/a.png", "/data/b.png"]);
    assert.match(requests[0].prompt, /换成夜景/);
    assert.deepEqual(store.getState().sources.map((source) => source.path), ["/data/a.png", "/data/b.png"]);

    // 有一张不在了：不发请求，输入框不动。
    await store.getState().regenerateFromHistory({ ...record, id: "r2", sourcePaths: ["/data/a.png", "/data/gone.png"] });
    assert.equal(requests.length, 1);
    assert.deepEqual(store.getState().sources.map((source) => source.path), ["/data/a.png", "/data/b.png"]);
    assert.ok(store.getState().toasts.some((toast) => /1 张源图或参考图用不了/.test(toast.text)));

    // 旧记录只记了第一张：只用它，并且说一声。
    await store.getState().regenerateFromHistory({ id: "r3", mode: "edit", prompt: "旧的", size: "1024x1024", quality: "medium", createdAt: 3, parentId: "/data/old.png" });
    await waitFor(() => !store.getState().isRunning && requests.length === 2);
    assert.deepEqual(requests[1].imagePaths, ["/data/old.png"]);
    assert.ok(store.getState().toasts.some((toast) => /旧记录/.test(toast.text)));
  } finally {
    delete service.RegisterImportedImageAsset;
  }
});

test("without a preview service a record's images are read in, so kernels that only take image data still send them", async () => {
  // 安卓和浏览器预览没有 RegisterImportedImageAsset，远程内核也不按路径读文件。
  const service = window.go.backend.Service;
  const png = "iVBORw0KGgoAAAANSUhEUg==";
  service.ReadImageAsBase64 = async (path) => {
    if (path.includes("gone")) throw new Error("文件不存在");
    return png;
  };
  try {
    store.setState({ mode: "generate", sources: [] });
    const record = {
      id: "r1", mode: "edit", prompt: "换成夜景", size: "1024x1024", quality: "medium", createdAt: 1,
      sourcePaths: ["/data/imports/a.png", "/data/imports/b.png"],
    };
    await store.getState().regenerateFromHistory(record);
    await waitFor(() => !store.getState().isRunning && requests.length === 1);
    assert.deepEqual(requests[0].imagePaths, ["/data/imports/a.png", "/data/imports/b.png"]);
    const { sources } = store.getState();
    assert.deepEqual(sources.map((source) => source.imageB64), [png, png]);
    assert.ok(sources.every((source) => source.imageBlob?.size > 0 && source.size === source.imageBlob.size));
    // 远程内核拿这组源图拼请求：两张都带上。
    assert.deepEqual(
      await resolveSourceDataURLs(sources, { imagePaths: [] }),
      [`data:image/png;base64,${png}`, `data:image/png;base64,${png}`],
    );

    // 有一张读不到：不发请求，输入框不动。
    await store.getState().regenerateFromHistory({ ...record, id: "r2", sourcePaths: ["/data/imports/a.png", "/data/imports/gone.png"] });
    assert.equal(requests.length, 1);
    assert.equal(store.getState().sources, sources);
    assert.ok(store.getState().toasts.some((toast) => /1 张源图或参考图用不了/.test(toast.text)));
  } finally {
    delete service.ReadImageAsBase64;
  }
});

test("a mask for another image or leftover annotations keep a record from regenerating", async () => {
  const service = window.go.backend.Service;
  service.RegisterImportedImageAsset = async (path) => ({ savedPath: path });
  try {
    const record = { id: "r1", mode: "edit", prompt: "换成夜景", size: "1024x1024", quality: "medium", createdAt: 1, sourcePaths: ["/data/a.png"] };
    const before = [{ path: "/tmp/other.png", name: "other.png", size: 0 }];
    store.setState({ sources: before, maskDataURL: "data:image/png;base64,AAAA", maskTargetPath: "/tmp/other.png" });
    await store.getState().regenerateFromHistory(record);
    assert.equal(requests.length, 0);
    assert.equal(store.getState().sources, before);
    assert.ok(store.getState().toasts.some((toast) => /蒙版是给另一张图画的/.test(toast.text)));

    store.setState({ maskDataURL: null, maskTargetPath: null, strokes: [], annotations: [{ id: "a1", x: 0, y: 0, width: 10, height: 10 }] });
    await store.getState().regenerateFromHistory(record);
    assert.equal(requests.length, 0);
    assert.ok(store.getState().toasts.some((toast) => /画布上有标注/.test(toast.text)));
  } finally {
    delete service.RegisterImportedImageAsset;
    store.setState({ annotations: [], maskDataURL: null, maskTargetPath: null, strokes: [] });
  }
});

test("a saved channel sends its headers while profile storage only keeps a count", async () => {
  const slots = storedKeys;
  Object.assign(window.go.backend.Service, {
    SetStoredAPIKey: async (id, value) => { slots.set(id, value); },
    DeleteStoredAPIKey: async id => { slots.delete(id); },
  });
  const customHeaders = [{ name: "X-Relay", value: "demo-token" }];
  const id = await store.getState().createProfile({
    name: "demo", apiMode: "images", apiKey: "demo-key", baseURL: "https://demo.example", customHeaders,
  });
  const slot = "headers:profile:" + id;
  assert.deepEqual(JSON.parse(slots.get(slot)), customHeaders);
  const stored = preferences.get("gptcodex.profiles");
  assert.equal(JSON.parse(stored)[0].customHeaderCount, 1);
  assert.ok(!stored.includes("demo-token"));
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning);
  assert.deepEqual(requests[0].customHeaders, customHeaders);
  await store.getState().deleteProfile(id);
  assert.equal(slots.has(slot), false);
});
