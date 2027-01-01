import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import "fake-indexeddb/auto";

// 真实 store + 真实事件线路，只把原生服务换成假的（和 studioStoreWorkflow 同一套搭法）。
const output = await mkdtemp(`${tmpdir()}/image-studio-queue-test-`);
await build({
  stdin: {
    contents: `export { useStudioStore } from "./src/state/studioStore.ts";
      export { emitLocalEvent } from "./src/platform/runtime/hostEvents.ts";
      export * as storage from "./src/lib/storage.ts";
      export * as runStore from "./src/lib/upstreamRunStore.ts";
      export { registerUIConfirm } from "./src/state/uiConfirm.ts";
      export * from "./src/platform/windows/workbench/workbenchBatch.ts";
      export { deriveRunGrid } from "./src/state/runGridSlots.ts";
      export { estimateCurrentRunCost, runSpendHit } from "./src/state/runSpendGuard.ts";
      export { saveUpstreamPricing } from "./src/lib/upstreamPricing.ts";
      export { retryWithProfile } from "./src/state/retryWithProfile.ts";
      export { readLastBatch } from "./src/state/batchPreferences.ts";
      export { outpaintBlockedReason } from "./src/state/studioStore.outpaint.ts";
      export { enqueueBlockReason } from "./src/state/studioStore.runQueue.ts";
      import { PlatformProvider } from "./src/platform/context.tsx";
      import { WbRunStage } from "./src/platform/windows/workbench/WbRunStage.tsx";
      import { BatchResultGrid } from "./src/components/canvas/BatchResultGrid.tsx";
      export function renderResults(items) {
        return [WbRunStage, BatchResultGrid].map((grid) => renderToStaticMarkup(h(PlatformProvider, null, h(grid, { items }))));
      }
      import { WbBatchFold } from "./src/platform/windows/workbench/WbInspectorFields.tsx";
      import { WorkbenchLayoutContext } from "./src/platform/windows/workbench/workbenchLayout.ts";
      import { createElement as h } from "react";
      import { renderToStaticMarkup } from "react-dom/server";
      export function renderFold(state) {
        return renderToStaticMarkup(h(WorkbenchLayoutContext.Provider, { value: {} },
          h(WbBatchFold, { resolutions: [{ value: "1k", label: "1K" }], ...state, batch: state.batchProcess })));
      }
      export { plannedRunImageCount, batchProcessEnabledFor } from "./src/state/submitInput.ts";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
  },
  outfile: `${output}/store.mjs`, bundle: true, format: "esm", platform: "node",
  jsx: "automatic", loader: { ".css": "empty" },
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: "windows", PACKAGE_VERSION: "test" }) },
});

const preferences = new Map([["gptcodex.starPrompted", "1"]]);
globalThis.localStorage = {
  getItem: (key) => preferences.get(key) ?? null,
  setItem: (key, value) => preferences.set(key, String(value)),
  removeItem: (key) => preferences.delete(key),
};
globalThis.document = { visibilityState: "hidden", querySelector: () => null };
globalThis.Audio = class {
  currentTime = 0;
  play() { return Promise.resolve(); }
};
globalThis.Notification = class {
  static permission = "granted";
  constructor() {}
};

let mode = "success";
const requests = [];
const timers = new Set();
// 凭据管理器：profile:<id> → key。
const storedKeys = new Map();
// 读 Key 的耗时，按调用顺序取，取完就不等。用来造「起跑前还在读 Key」的空档。
const keyReadDelays = [];
let emitLocalEvent;
function startJob(options) {
  requests.push(options);
  if (mode === "submit-error") throw new Error("service unavailable");
  if (mode === "hold") return { jobId: options.requestedJobId };
  const timer = setTimeout(() => {
    timers.delete(timer);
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
  return { jobId: options.requestedJobId };
}
globalThis.window = { runtime: {}, go: { backend: { Service: {
  Generate: startJob, Edit: startJob,
  Cancel(jobId) { emitLocalEvent(`error:${jobId}`, { message: "context canceled" }); },
  async GetStoredAPIKey(user) {
    const wait = keyReadDelays.shift();
    if (wait) await delay(wait);
    return storedKeys.get(user) ?? "";
  },
} } } };

const bundle = await import(pathToFileURL(`${output}/store.mjs`));
const { useStudioStore: store, storage, runStore, registerUIConfirm, plannedRunImageCount } = bundle;
emitLocalEvent = bundle.emitLocalEvent;
const baseline = store.getState();

// 确认框：默认全放行，个别用例改成记录下来 / 拒绝。
let confirmCalls = [];
let confirmAnswer = true;
let unregisterConfirm = () => {};

test.beforeEach(async () => {
  for (const timer of timers) clearTimeout(timer);
  timers.clear(); requests.length = 0; confirmCalls = [];
  mode = "success"; confirmAnswer = true;
  service.SaveBatchOutput = () => "/out/saved.png";
  storedKeys.clear();
  keyReadDelays.length = 0;
  await storage.clearHistoryStorage();
  await runStore.clearUpstreamRuns();
  unregisterConfirm();
  unregisterConfirm = registerUIConfirm((request) => {
    confirmCalls.push(request);
    return Promise.resolve(confirmAnswer);
  });
  store.setState({
    ...baseline, history: [], batchResults: [], toasts: [], runningJobs: [], runningJobMeta: {},
    runQueue: [], runQueuePaused: {},
    apiKey: "fixture-key", baseURL: "https://fixture.invalid", prompt: "fixture prompt", apiMode: "images",
    imageModelID: "gpt-image-1", mode: "generate", batchCount: 1, savePromptSuppressed: true,
    completionSound: { enabled: false, mode: "default", customName: "", customDataURL: "" },
    completionNotification: { enabled: false },
    pushToast(text, kind, ttl, action) {
      store.setState((state) => ({ toasts: [...state.toasts, { id: `toast-${state.toasts.length}-${text}`, text, kind, action }] }));
    },
  });
});
test.after(async () => {
  for (const timer of timers) clearTimeout(timer);
  unregisterConfirm();
  await rm(output, { recursive: true, force: true });
});
async function waitFor(check) {
  const deadline = Date.now() + 4000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`store did not settle: ${store.getState().errorMessage}`);
    await delay(5);
  }
}
const toastTexts = () => store.getState().toasts.map((toast) => toast.text);
const queueOf = () => store.getState().runQueue.filter((item) => item.workspaceId === store.getState().activeWorkspaceId);

test("这次一共出几张：和真正发出去的一样，批量目录一张图出一张", () => {
  const loop = { enabled: false, totalCount: 7, concurrency: 2, autoSave: false, autoSaveDir: "", livePreview: false };
  const batch = { enabled: false, inputDir: "", discoveredSources: [], outputMode: "same_dir", outputDir: "", fileNamePrefix: "", concurrency: 2, retryOnFailure: false, autoAspectResolution: "" };
  const base = {
    ...store.getState(), mode: "generate", editSourceMode: "manual", batchCount: 3, prompt: "一只猫",
    loopGeneration: loop, batchProcess: batch, compareEnabled: false,
  };
  assert.equal(plannedRunImageCount(base), 3);
  // 变量：2 种组合各出 3 张。
  assert.equal(plannedRunImageCount({ ...base, prompt: "{红|蓝}色的猫" }), 6);
  assert.equal(plannedRunImageCount({ ...base, loopGeneration: { ...loop, enabled: true } }), 7);
  // 批量目录处理：每张输入图出一张，不乘「张数」（submit 里 totalJobs 就是图片数）。
  const three = [
    { path: "/in/a.png", name: "a.png" },
    { path: "/in/b.png", name: "b.png" },
    { path: "/in/c.png", name: "c.png" },
  ];
  const batchOn = { ...base, mode: "edit", editSourceMode: "batch", batchProcess: { ...batch, enabled: true, discoveredSources: three } };
  assert.equal(plannedRunImageCount(batchOn), 3);
  // 两者冲突时提交会被拦截，预估仍显示源图数。
  assert.equal(plannedRunImageCount({ ...batchOn, loopGeneration: { ...loop, enabled: true } }), 3);
});

// ---- 提示词变量 ----

test("每种组合出一张，各带自己那条提示词，格子上标着组合", async () => {
  store.setState({ prompt: "一只{橘|黑}猫在{窗台|沙发}上" });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && store.getState().history.length === 4);
  assert.deepEqual(requests.map((request) => request.prompt), [
    "一只橘猫在窗台上", "一只橘猫在沙发上", "一只黑猫在窗台上", "一只黑猫在沙发上",
  ]);
  // 每条历史记录存的是它自己那条展开后的提示词。
  assert.deepEqual(store.getState().history.map((item) => item.prompt).sort(), [
    "一只橘猫在窗台上", "一只橘猫在沙发上", "一只黑猫在窗台上", "一只黑猫在沙发上",
  ].sort());
  // 网格每格标自己的组合。
  const slots = store.getState().runSlots[store.getState().activeWorkspaceId];
  assert.equal(slots.count, 4);
  assert.deepEqual(slots.variants.labels, {
    0: "橘 · 窗台", 1: "橘 · 沙发", 2: "黑 · 窗台", 3: "黑 · 沙发",
  });
  assert.equal(slots.compare, undefined);
});

test("每种组合出两张时总张数翻倍，同一组合占相邻格子", async () => {
  store.setState({ prompt: "{红|蓝}色", batchCount: 2 });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && store.getState().history.length === 4);
  assert.equal(requests.length, 4);
  assert.deepEqual(requests.map((request) => request.prompt), ["红色", "红色", "蓝色", "蓝色"]);
  const slots = store.getState().runSlots[store.getState().activeWorkspaceId];
  assert.deepEqual(slots.variants.labels, { 0: "红", 1: "红", 2: "蓝", 3: "蓝" });
});

test("粘进来的 JSON 提示词原样发出去，不当变量", async () => {
  const json = '{"prompt": "a cat", "n": 1}';
  store.setState({ prompt: json });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 1);
  assert.equal(requests[0].prompt, json);
  assert.equal(store.getState().runSlots[store.getState().activeWorkspaceId].variants, undefined);
});

test("变量超过组合上限就不发请求，toast 说明", async () => {
  store.setState({ prompt: "{a|b|c}{d|e|f}{g|h|i}{j|k|l}" });
  await store.getState().submit();
  assert.equal(requests.length, 0);
  assert.equal(store.getState().isRunning, false);
  assert.ok(toastTexts().some((text) => /最多 32 种/.test(text)));
});

test("变量不能和多渠道对比、循环出图、批量处理同时用", async () => {
  const profiles = [
    { id: "a", name: "渠道A", provider: "openai", apiMode: "images", requestPolicy: "openai", baseURL: "https://a.invalid", textModelID: "", imageModelID: "gpt-image-1", reasoningEffort: "xhigh", concurrencyLimit: 0, createdAt: 1 },
    { id: "b", name: "渠道B", provider: "openai", apiMode: "images", requestPolicy: "openai", baseURL: "https://b.invalid", textModelID: "", imageModelID: "gpt-image-2", reasoningEffort: "xhigh", concurrencyLimit: 0, createdAt: 2 },
  ];
  // 两个渠道都填好 Key，否则会先被「没填 Key」拦下，测不到变量这一条。
  storedKeys.set("profile:b", "key-b");
  store.setState({ prompt: "{红|蓝}色", profiles, activeProfileId: "a", compareEnabled: true, compareProfileIds: ["a", "b"] });
  await store.getState().submit();
  assert.equal(requests.length, 0);
  assert.ok(toastTexts().some((text) => /多渠道对比/.test(text)));

  store.setState({ toasts: [], compareEnabled: false, compareProfileIds: [], profiles: [], activeProfileId: "",
    loopGeneration: { enabled: true, totalCount: 4, concurrency: 2, autoSave: false, autoSaveDir: "", livePreview: false } });
  await store.getState().submit();
  assert.equal(requests.length, 0);
  assert.ok(toastTexts().some((text) => /循环出图/.test(text)));
});

test("变量张数超过 4 要先问一句，用户取消就不发", async () => {
  store.setState({ prompt: "{a|b|c}{d|e}" });
  confirmAnswer = false;
  await store.getState().submit();
  assert.equal(requests.length, 0);
  assert.equal(store.getState().isRunning, false);
  assert.equal(confirmCalls.length, 1);
  assert.match(confirmCalls[0].title, /这次会按 6 种组合各出 1 张，共 6 张。继续？/);

  confirmAnswer = true;
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 6);
  assert.equal(confirmCalls.length, 2);
});

test("四张及以内的变量不打扰用户", async () => {
  store.setState({ prompt: "{a|b}{c|d}" });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 4);
  assert.deepEqual(confirmCalls, []);
});

// ---- 生成队列 ----

test("出图中加入队列：第一轮跑完用快照里的提示词，输入框后来改了也不影响", async () => {
  mode = "hold";
  store.setState({ prompt: "第一张" });
  await store.getState().submit();
  assert.equal(store.getState().isRunning, true);

  store.setState({ prompt: "第二张" });
  assert.equal(await store.getState().enqueueRun(), true);
  assert.equal(queueOf().length, 1);
  assert.equal(queueOf()[0].promptPreview, "第二张");
  assert.equal(queueOf()[0].imageCount, 1);

  // 排完队接着改输入框：排好的那一项不受影响。
  store.setState({ prompt: "第三张（还在写）" });

  // 第一轮结束 → 自动跑第二项。
  mode = "success";
  emitLocalEvent(`result:${requests[0].requestedJobId}`, {
    mode: "generate", prompt: requests[0].prompt, outputFormat: "png", imageB64: "AQID", savedPath: "/tmp/a.png",
  });
  await waitFor(() => requests.length === 2);
  assert.equal(requests[1].prompt, "第二张");
  assert.equal(queueOf().length, 0);
  // 输入框里还是用户正在写的那条。
  assert.equal(store.getState().prompt, "第三张（还在写）");
  await waitFor(() => !store.getState().isRunning);
});

test("加入队列把蒙版和标注带走，提示词和源图留在输入框里", async () => {
  mode = "hold";
  store.setState({ mode: "edit", sources: [{ path: "/tmp/source.png", name: "source.png", size: 0 }], prompt: "改一下" });
  await store.getState().submit();
  await waitFor(() => requests.length === 1);

  store.setState({
    annotations: [{ id: "a1", x: 0, y: 0, width: 10, height: 10 }],
    strokes: [{ points: [1, 2, 3, 4], size: 10 }],
    maskDataURL: "data:image/png;base64,AAAA",
    maskTargetPath: "/tmp/source.png",
    tool: "mask",
  });
  await store.getState().enqueueRun();
  const state = store.getState();
  // 画布上清掉了。
  assert.deepEqual(state.annotations, []);
  assert.deepEqual(state.strokes, []);
  assert.equal(state.maskDataURL, null);
  assert.equal(state.maskTargetPath, null);
  assert.equal(state.tool, "pan");
  // 提示词和源图还在。
  assert.equal(state.prompt, "改一下");
  assert.deepEqual(state.sources.map((source) => source.path), ["/tmp/source.png"]);
  // 快照里带着蒙版和标注。
  assert.equal(queueOf()[0].input.maskDataURL, "data:image/png;base64,AAAA");
  assert.equal(queueOf()[0].input.annotations.length, 1);
  assert.equal(queueOf()[0].input.strokes.length, 1);
});

test("排队那一项开跑时不改输入框里的张数，也不清掉入队后新画的标注", async () => {
  mode = "hold";
  store.setState({ mode: "edit", sources: [{ path: "/tmp/source.png", name: "source.png", size: 0 }], prompt: "第一轮" });
  await store.getState().submit();
  await waitFor(() => requests.length === 1);

  // 排一项出 2 张的。
  store.getState().setField("batchCount", 2);
  store.setState({ prompt: "排队的那项" });
  assert.equal(await store.getState().enqueueRun(), true);

  // 入队后改了张数，留给下一次。
  store.getState().setField("batchCount", 4);

  // 第一轮失败，队列停住；用户趁这会儿在画布上画了新标注，也是留给下一次的。
  emitLocalEvent(`error:${requests[0].requestedJobId}`, { message: "HTTP 503" });
  await waitFor(() => !store.getState().isRunning);
  assert.equal(queueOf().length, 1);
  const fresh = [{ id: "n1", kind: "rect", x: 1, y: 1, width: 5, height: 5, color: "#ff4d4d" }];
  store.setState({ annotations: fresh });

  // 点继续 → 排队那一项按快照出 2 张。
  mode = "success";
  store.getState().resumeRunQueue();
  await waitFor(() => requests.length === 3);
  assert.ok(requests.slice(1).every((request) => request.prompt.includes("排队的那项")));
  const state = store.getState();
  assert.equal(state.batchCount, 4);
  assert.deepEqual(state.annotations, fresh);
  await waitFor(() => !store.getState().isRunning);
  assert.equal(store.getState().batchCount, 4);
});

test("上一轮失败：队列暂停，点继续才接着跑", async () => {
  mode = "hold";
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  store.setState({ prompt: "排队的那张" });
  await store.getState().enqueueRun();

  // 第一轮失败。
  emitLocalEvent(`error:${requests[0].requestedJobId}`, { message: "HTTP 503" });
  await waitFor(() => !store.getState().isRunning);
  await delay(30);
  // 没有自动往下跑。
  assert.equal(requests.length, 1);
  assert.equal(store.getState().runQueuePaused[store.getState().activeWorkspaceId], true);
  assert.equal(queueOf().length, 1);

  // 点继续。
  mode = "success";
  store.getState().resumeRunQueue();
  await waitFor(() => requests.length === 2);
  assert.equal(requests[1].prompt, "排队的那张");
  assert.equal(store.getState().runQueuePaused[store.getState().activeWorkspaceId], undefined);
  await waitFor(() => !store.getState().isRunning);
});

test("用户停止这一轮也让队列暂停", async () => {
  mode = "hold";
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  await store.getState().enqueueRun();
  await store.getState().cancel();
  await delay(30);
  assert.equal(requests.length, 1);
  assert.equal(store.getState().runQueuePaused[store.getState().activeWorkspaceId], true);
  assert.equal(queueOf().length, 1);
});

test("队列成功跑完一项接一项", async () => {
  mode = "hold";
  store.setState({ prompt: "第一" });
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  store.setState({ prompt: "第二" });
  await store.getState().enqueueRun();
  store.setState({ prompt: "第三" });
  await store.getState().enqueueRun();
  assert.equal(queueOf().length, 2);

  mode = "success";
  emitLocalEvent(`result:${requests[0].requestedJobId}`, {
    mode: "generate", prompt: "第一", outputFormat: "png", imageB64: "AQID", savedPath: "/tmp/a.png",
  });
  await waitFor(() => requests.length === 3 && !store.getState().isRunning);
  assert.deepEqual(requests.map((request) => request.prompt), ["第一", "第二", "第三"]);
  assert.equal(queueOf().length, 0);
});

test("能单独删一项，也能清空", async () => {
  mode = "hold";
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  for (const prompt of ["甲", "乙", "丙"]) {
    store.setState({ prompt });
    await store.getState().enqueueRun();
  }
  assert.deepEqual(queueOf().map((item) => item.promptPreview), ["甲", "乙", "丙"]);

  store.getState().removeQueuedRun(queueOf()[1].id);
  assert.deepEqual(queueOf().map((item) => item.promptPreview), ["甲", "丙"]);

  store.getState().clearRunQueue();
  assert.deepEqual(queueOf(), []);
  // 清空后「已暂停」也跟着清掉。
  assert.equal(store.getState().runQueuePaused[store.getState().activeWorkspaceId], undefined);
});

test("最多 10 项，满了就拦下来", async () => {
  mode = "hold";
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  for (let i = 0; i < 10; i++) {
    store.setState({ prompt: `第 ${i} 项` });
    assert.equal(await store.getState().enqueueRun(), true);
  }
  assert.equal(queueOf().length, 10);
  store.setState({ toasts: [] });
  assert.equal(await store.getState().enqueueRun(), false);
  assert.equal(queueOf().length, 10);
  assert.ok(toastTexts().some((text) => /最多 10 项/.test(text)));
});

test("队列按工作区分：别的工作区当前时不跑它的队列，切回来才接着跑", async () => {
  mode = "hold";
  // 真实工作区（baseline 里还没有工作区，切换要按 id 找得到才行）。
  store.getState().newWorkspace("甲");
  const first = store.getState().activeWorkspaceId;
  store.setState({ prompt: "第一张" });
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  store.setState({ prompt: "A 工作区排的" });
  await store.getState().enqueueRun();
  assert.equal(queueOf()[0].workspaceId, first);

  // 切到新工作区：A 的队列不跟过来，也不会在这里起跑。
  store.getState().newWorkspace("乙");
  const second = store.getState().activeWorkspaceId;
  assert.notEqual(second, first);
  await delay(30);
  assert.equal(requests.length, 1);
  assert.deepEqual(queueOf(), []);
  assert.equal(store.getState().runQueue.length, 1);
  assert.equal(store.getState().runQueue[0].workspaceId, first);

  // A 那一轮在后台跑完了：当前在 B，所以不去启动 A 的队列。
  mode = "success";
  emitLocalEvent(`result:${requests[0].requestedJobId}`, {
    mode: "generate", prompt: requests[0].prompt, outputFormat: "png", imageB64: "AQID", savedPath: "/tmp/a.png",
  });
  await delay(40);
  assert.equal(requests.length, 1);
  assert.equal(store.getState().runQueue.length, 1);

  // 切回 A：它已经不在跑了，队列接着跑。
  store.getState().switchWorkspace(first);
  await waitFor(() => requests.length === 2);
  assert.equal(requests[1].prompt, "A 工作区排的");
  await waitFor(() => !store.getState().isRunning);
});

test("关掉工作区把它排着的项目一起丢掉", async () => {
  mode = "hold";
  store.getState().newWorkspace("要关掉的");
  const doomed = store.getState().activeWorkspaceId;
  store.setState({ prompt: "排着的" });
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  await store.getState().enqueueRun();
  assert.equal(store.getState().runQueue.filter((item) => item.workspaceId === doomed).length, 1);

  store.getState().newWorkspace("留下的");
  store.getState().closeWorkspace(doomed);
  assert.deepEqual(store.getState().runQueue.filter((item) => item.workspaceId === doomed), []);
  assert.equal(store.getState().runQueuePaused[doomed], undefined);
});

test("排队时就把变量展开后的张数算好，轮到它时不再问确认", async () => {
  mode = "hold";
  await store.getState().submit();
  await waitFor(() => requests.length === 1);

  store.setState({ prompt: "{a|b|c}{d|e}" });
  assert.equal(await store.getState().enqueueRun(), true);
  // 入队时问过一次。
  assert.equal(confirmCalls.length, 1);
  assert.equal(queueOf()[0].imageCount, 6);

  mode = "success";
  emitLocalEvent(`result:${requests[0].requestedJobId}`, {
    mode: "generate", prompt: requests[0].prompt, outputFormat: "png", imageB64: "AQID", savedPath: "/tmp/a.png",
  });
  // 轮到它时展开成 6 条，并且没有再问。
  await waitFor(() => requests.length === 7);
  assert.deepEqual(requests.slice(1).map((request) => request.prompt), ["ad", "ae", "bd", "be", "cd", "ce"]);
  assert.equal(confirmCalls.length, 1);
  await waitFor(() => !store.getState().isRunning);
});

test("提示词为空、变量超限的项目加不进队列", async () => {
  mode = "hold";
  await store.getState().submit();
  await waitFor(() => requests.length === 1);

  store.setState({ prompt: "   " });
  assert.equal(await store.getState().enqueueRun(), false);
  assert.ok(toastTexts().some((text) => /请先写提示词/.test(text)));

  store.setState({ toasts: [], prompt: "{a|b|c}{d|e|f}{g|h|i}{j|k|l}" });
  assert.equal(await store.getState().enqueueRun(), false);
  assert.ok(toastTexts().some((text) => /最多 32 种/.test(text)));
  assert.deepEqual(queueOf(), []);
});

test("快照里的渠道没了：这一项放回队首，队列暂停", async () => {
  mode = "hold";
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  store.setState({ prompt: "排队的" });
  await store.getState().enqueueRun();
  // 让这一项的快照失效：把它的 Key 抹掉（快照是入队时拍的，所以直接改它）。
  store.setState((state) => ({
    runQueue: state.runQueue.map((item) => ({ ...item, input: { ...item.input, apiKey: "  " } })),
  }));

  emitLocalEvent(`result:${requests[0].requestedJobId}`, {
    mode: "generate", prompt: requests[0].prompt, outputFormat: "png", imageB64: "AQID", savedPath: "/tmp/a.png",
  });
  await waitFor(() => !store.getState().isRunning);
  await waitFor(() => store.getState().runQueuePaused[store.getState().activeWorkspaceId] === true);
  // 没发出去，项目还在队列里，错误提示在。
  assert.equal(requests.length, 1);
  assert.equal(queueOf().length, 1);
  assert.match(store.getState().errorMessage, /请填写 API Key/);
});

test("轮到排队那一项时被手动出图抢先：这一项留在队首，那一轮跑完再接着跑", async () => {
  // 当前渠道配了备用上游：起跑前要先去凭据管理器读备用渠道的 Key，用户在这段
  // 空档里又点了一次生成。
  const profiles = [
    { id: "main", name: "主渠道", provider: "openai", apiMode: "images", requestPolicy: "openai", baseURL: "https://fixture.invalid", textModelID: "", imageModelID: "gpt-image-1", reasoningEffort: "xhigh", concurrencyLimit: 0, createdAt: 1, fallbackProfileId: "spare" },
    { id: "spare", name: "备用", provider: "openai", apiMode: "images", requestPolicy: "openai", baseURL: "https://spare.invalid", textModelID: "", imageModelID: "gpt-image-1", reasoningEffort: "xhigh", concurrencyLimit: 0, createdAt: 2 },
  ];
  storedKeys.set("profile:spare", "key-spare");
  mode = "hold";
  store.setState({ profiles, activeProfileId: "main", prompt: "第一" });
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  store.setState({ prompt: "排队的" });
  assert.equal(await store.getState().enqueueRun(), true);

  // 排队那一项读 Key 慢，用户手动这次读得快：手动的先起跑。
  keyReadDelays.push(60, 0);
  store.setState({ prompt: "手动的" });
  emitLocalEvent(`result:${requests[0].requestedJobId}`, {
    mode: "generate", prompt: "第一", outputFormat: "png", imageB64: "AQID", savedPath: "/tmp/a.png",
  });
  await waitFor(() => !store.getState().isRunning);
  await store.getState().submit();
  await waitFor(() => requests.length === 2);
  assert.equal(requests[1].prompt, "手动的");

  // 排队那一项读完 Key 发现已经有一轮在跑：没发，也没丢，队列不算暂停。
  await delay(100);
  assert.equal(requests.length, 2);
  assert.deepEqual(queueOf().map((item) => item.promptPreview), ["排队的"]);
  assert.equal(store.getState().runQueuePaused[store.getState().activeWorkspaceId], undefined);

  // 手动那一轮跑完，接着跑排队的那一项。
  emitLocalEvent(`result:${requests[1].requestedJobId}`, {
    mode: "generate", prompt: "手动的", outputFormat: "png", imageB64: "AQID", savedPath: "/tmp/b.png",
  });
  await waitFor(() => requests.length === 3);
  assert.equal(requests[2].prompt, "排队的");
  assert.equal(queueOf().length, 0);
});

test("手动点的生成撞上刚起跑的一轮：说一声，不悄悄吞掉", async () => {
  const profiles = [
    { id: "main", name: "主渠道", provider: "openai", apiMode: "images", requestPolicy: "openai", baseURL: "https://fixture.invalid", textModelID: "", imageModelID: "gpt-image-1", reasoningEffort: "xhigh", concurrencyLimit: 0, createdAt: 1, fallbackProfileId: "spare" },
    { id: "spare", name: "备用", provider: "openai", apiMode: "images", requestPolicy: "openai", baseURL: "https://spare.invalid", textModelID: "", imageModelID: "gpt-image-1", reasoningEffort: "xhigh", concurrencyLimit: 0, createdAt: 2 },
  ];
  storedKeys.set("profile:spare", "key-spare");
  mode = "hold";
  store.setState({ profiles, activeProfileId: "main", prompt: "慢的" });
  // 第一次读 Key 慢，第二次快：第二次先起跑，第一次读完时已经有一轮在跑了。
  keyReadDelays.push(60, 0);
  const slow = store.getState().submit();
  store.setState({ prompt: "快的" });
  await store.getState().submit();
  await slow;
  assert.deepEqual(requests.map((request) => request.prompt), ["快的"]);
  assert.ok(toastTexts().some((text) => /已经有一轮在出图了/.test(text)), toastTexts().join(" | "));
});

const demoSources = ["a", "b", "c"].map((name) => ({ name: name + ".png", path: "/in/" + name + ".png", size: 10 }));
const service = window.go.backend.Service;
service.ChooseBatchInputDir = () => ({ directory: "/in", images: demoSources });
service.ChooseBatchInputFiles = () => ({ files: demoSources.slice(0, 2) });

test("文生图展示折叠入口，取消不改状态，选文件或目录切图生图并展开设置", async () => {
  const html = bundle.renderFold(store.getState());
  assert.match(html, /图生图可用/);
  assert.match(html, /切到图生图并选择图片/);
  assert.match(html, /切到图生图并选择文件夹/);
  assert.doesNotMatch(html, /<details[^>]*open/);
  for (const [choice, method, count] of [["files", "ChooseBatchInputFiles", 2], ["folder", "ChooseBatchInputDir", 3]]) {
    store.setState({ mode: "generate" });
    const before = store.getState();
    const reveal = [];
    const pick = service[method];
    service[method] = () => ({});
    await bundle.enterBatch(choice, (target) => reveal.push(target));
    assert.equal(store.getState(), before);
    assert.deepEqual(reveal, []);
    service[method] = pick;
    await bundle.enterBatch(choice, (target) => reveal.push(target));
    assert.deepEqual(reveal, ["batch"]);
    const state = store.getState();
    assert.equal(state.mode, "edit");
    assert.equal(bundle.batchProcessEnabledFor(state), true);
    assert.equal(bundle.batchSubmitLabel(state), "批量编辑 " + count + " 张");
    assert.match(bundle.renderFold(state), /<details[^>]*open/);
  }
});

test("退出保留队列，目录和图片不会自行启用批处理，可恢复或另选", async () => {
  await store.getState().chooseBatchInputDir();
  assert.match(bundle.outpaintBlockedReason(store.getState()), /批量/);
  bundle.setBatchActive(false);
  const off = store.getState();
  assert.equal(off.editSourceMode, "manual");
  assert.equal(off.batchProcess.enabled, false);
  assert.equal(bundle.batchSubmitLabel(off), null);
  assert.equal(off.batchProcess.discoveredSources.length, 3);
  const stale = { ...off, editSourceMode: "batch" };
  assert.equal(bundle.batchProcessEnabledFor(stale), false);
  assert.equal(plannedRunImageCount(stale), 1);
  assert.equal(bundle.outpaintBlockedReason(stale), undefined);
  await bundle.enterBatch("resume", () => {});
  assert.equal(plannedRunImageCount(store.getState()), 3);
  assert.deepEqual(store.getState().batchProcess.discoveredSources, off.batchProcess.discoveredSources);
  bundle.setBatchActive(false);
  await store.getState().chooseBatchInputFiles();
  assert.equal(store.getState().batchProcess.inputDir, "");
  assert.equal(plannedRunImageCount(store.getState()), 2);
});

test("批处理提交和排队都拦截循环、蒙版、对比和提示词变量", async () => {
  await store.getState().chooseBatchInputDir();
  const active = store.getState();
  for (const [patch, reason] of [
    [{ loopGeneration: { ...active.loopGeneration, enabled: true } }, /循环/],
    [{ maskDataURL: "mask" }, /蒙版/],
    [{ compareEnabled: true }, /对比/],
    [{ prompt: "{A|B}" }, /变量/],
  ]) {
    store.setState({ ...active, ...patch });
    assert.match(bundle.enqueueBlockReason(store.getState()), reason);
    await store.getState().submit();
    assert.match(store.getState().errorMessage || toastTexts().at(-1), reason);
  }
  assert.equal(requests.length, 0);
});

test("批处理每张源图一项，按原目录或自定义目录保存，允许空前缀", async () => {
  const saved = [];
  service.SaveBatchOutput = (_, path, dir, prefix) => saved.push([path, dir, prefix]);
  await store.getState().chooseBatchInputDir();
  for (const [outputMode, outputDir, fileNamePrefix] of [
    ["source_dir", "", "processed-"], ["custom_dir", "/out", ""],
  ]) {
    saved.length = 0;
    requests.length = 0;
    const state = store.getState();
    state.setField("batchProcess", { ...state.batchProcess, outputMode, outputDir, fileNamePrefix, retryOnFailure: !!fileNamePrefix, concurrency: 1 });
    await store.getState().submit();
    await waitFor(() => !store.getState().isRunning);
    assert.deepEqual(requests.map((request) => request.imagePaths), demoSources.map(({ path }) => [path]));
    assert.ok(requests.every((request) => request.autoRetryEnabled === !!fileNamePrefix));
    assert.deepEqual(saved, demoSources.map(({ path }) => [path, outputDir, fileNamePrefix]));
  }
});

test("批处理限制并发，停止时不再补发下一张", async () => {
  mode = "hold";
  await store.getState().chooseBatchInputDir();
  const state = store.getState();
  for (const [value, expected] of [[0, 1], [10, 9], [2, 2]]) {
    state.setField("batchProcess", { ...state.batchProcess, concurrency: value });
    assert.equal(store.getState().batchProcess.concurrency, expected);
  }
  await store.getState().submit();
  await waitFor(() => requests.length >= 2);
  await store.getState().cancel();
  await delay(25);
  assert.equal(requests.length, 2);
  assert.equal(store.getState().isRunning, false);
  assert.equal(store.getState().errorMessage, null);
  assert.deepEqual(store.getState().runningJobs, []);
});

test("工作区独立保存批处理，重启恢复上次配置和列表但不自动启用", async () => {
  store.getState().newWorkspace("A");
  const first = store.getState().activeWorkspaceId;
  await store.getState().chooseBatchInputDir();
  const active = store.getState();
  active.setField("batchProcess", { ...active.batchProcess, concurrency: 6, fileNamePrefix: "" });
  store.getState().newWorkspace("B");
  assert.equal(store.getState().batchProcess.discoveredSources.length, 0);
  const restored = bundle.readLastBatch();
  assert.equal(restored.enabled, false);
  assert.equal(restored.concurrency, 6);
  assert.equal(restored.fileNamePrefix, "");
  assert.equal(restored.discoveredSources.length, 3);
  store.getState().switchWorkspace(first);
  assert.equal(bundle.batchProcessEnabledFor(store.getState()), true);
  assert.equal(plannedRunImageCount(store.getState()), 3);
});

test("批处理提交与排队都检查源图、输出目录、前缀和本地内核", async () => {
  await store.getState().chooseBatchInputDir();
  const active = store.getState();
  for (const [patch, reason] of [
    [{ discoveredSources: [] }, /文件夹或多张图片/],
    [{ outputMode: "custom_dir", outputDir: " " }, /输出文件夹/],
    ...[...'/\\:*?"<>|\n'].map((char) => [{ fileNamePrefix: "bad" + char }, /前缀/]),
    [null, /本地内核/],
  ]) {
    store.setState({ ...active, batchProcess: { ...active.batchProcess, ...patch }, kernelRuntimeMode: patch ? "auto" : "remote" });
    assert.equal(await store.getState().enqueueRun(), false);
    assert.match(toastTexts().at(-1), reason);
    await store.getState().submit();
    assert.match(store.getState().errorMessage, reason);
  }
  assert.equal(requests.length, 0);
});

test("批处理按源图保留生成与保存失败，等待落盘，暂停后续队列，只提示一次", async () => {
  store.getState().newWorkspace("批处理");
  await store.getState().chooseBatchInputDir();
  const { activeWorkspaceId: id, batchProcess } = store.getState();
  store.setState({ prompt: "测试", savePromptSuppressed: false, batchProcess: { ...batchProcess, concurrency: 1 } });
  mode = "hold";
  let release;
  service.SaveBatchOutput = (_, path) => {
    if (path === "/in/b.png") throw new Error("disk full in /canceled/");
    return new Promise((resolve) => { release = resolve; });
  };
  await store.getState().submit();
  assert.equal(store.getState().runSlots[id].count, 1);
  store.setState({ mode: "generate", prompt: "稍后再跑" });
  assert.equal(await store.getState().enqueueRun(), true);
  mode = "success";
  emitLocalEvent("error:" + requests[0].requestedJobId, { message: "HTTP 503" });
  await waitFor(() => !!release);
  assert.equal(store.getState().jobsCompleted, 2);
  assert.equal(store.getState().isRunning, true);
  release("/out/c.png");
  await waitFor(() => !store.getState().isRunning);
  await delay(20);
  const state = store.getState();
  assert.equal(requests.length, 3);
  assert.equal(state.runQueuePaused[id], true);
  assert.equal(state.history.length, 2);
  assert.equal(state.batchResults.length, 1);
  const { count, failures } = state.runSlots[id];
  assert.equal(count, 3);
  assert.match(failures[0], /a.png.*503/);
  assert.match(failures[1], /b.png.*disk full/);
  const grid = bundle.deriveRunGrid({ ...state, runSlotCount: count, failures, results: state.batchResults, previews: [] });
  assert.equal(grid.failedCount, 2);
  assert.deepEqual(grid.slots.map((slot) => slot.type), ["failed", "failed", "result"]);
  assert.equal(state.savePromptRequest, null);
  assert.deepEqual(toastTexts().filter((text) => /已完成|批处理完成|生成失败/.test(text)), ["批处理完成 · 已保存 1 张 · 失败 2 张"]);
});

test("保存失败不重画、不能整批重试：再存一次只补存；没画出来的只重画那几张", async () => {
  store.getState().newWorkspace("补存");
  await store.getState().chooseBatchInputDir();
  const { activeWorkspaceId: id, batchProcess } = store.getState();
  store.setState({ prompt: "测试", batchProcess: { ...batchProcess, concurrency: 1, retryOnFailure: true } });
  let failSave = true;
  const saved = [];
  service.SaveBatchOutput = (_, path) => {
    if (path === "/in/a.png" && failSave) throw new Error("disk full");
    saved.push(path);
    return "/out/" + path.split("/").pop();
  };
  const originalEdit = service.Edit;
  service.Edit = (options) => {
    if (options.imagePaths?.[0] === "/in/b.png" && requests.length < 3) {
      requests.push(options);
      setTimeout(() => emitLocalEvent("error:" + options.requestedJobId, { message: "HTTP 503" }), 5);
      return { jobId: options.requestedJobId };
    }
    return startJob(options);
  };
  try {
    await store.getState().submit();
    await waitFor(() => !store.getState().isRunning);
    await delay(20);
    let state = store.getState();
    // 三张各请求一次：a 画好了没存进去、b 上游失败、c 正常。保存失败不会再发请求。
    assert.equal(requests.length, 3);
    assert.equal(state.errorCanRetry, false);
    assert.deepEqual(state.batchRetry[id].regenerate.map((source) => source.path), ["/in/b.png"]);
    assert.deepEqual(state.batchRetry[id].resave.map((entry) => entry.sourcePath), ["/in/a.png"]);
    assert.equal(Object.keys(state.runSlots[id].failures).length, 2);

    failSave = false;
    await state.retryBatchSaves();
    state = store.getState();
    assert.equal(requests.length, 3, "再存一次不请求上游");
    assert.ok(saved.includes("/in/a.png"));
    assert.deepEqual(state.batchRetry[id].resave, []);
    assert.equal(Object.keys(state.runSlots[id].failures).length, 1);

    await state.submit({ batchSources: state.batchRetry[id].regenerate });
    await waitFor(() => !store.getState().isRunning);
    await delay(20);
    state = store.getState();
    assert.deepEqual(requests.slice(3).map((request) => request.imagePaths[0]), ["/in/b.png"]);
    assert.equal(state.batchRetry[id], undefined);
    assert.equal(state.batchProcess.discoveredSources.length, 3, "重画几张不改动原来的队列");
  } finally {
    service.Edit = originalEdit;
  }
});

test("停止后忽略延迟的提交失败和保存回调，关标签页不会补发", async (t) => {
  store.getState().newWorkspace("保留");
  store.getState().newWorkspace("关闭");
  const id = store.getState().activeWorkspaceId;
  await store.getState().chooseBatchInputDir();
  store.setState({ prompt: "测试", batchProcess: { ...store.getState().batchProcess, concurrency: 1 } });
  let reject;
  const edit = t.mock.method(service, "Edit", () => new Promise((_, fail) => { reject = fail; }));
  await store.getState().submit();
  await store.getState().cancel();
  reject(new Error("late rpc error"));
  await delay(10);
  assert.equal(store.getState().errorMessage, null);
  edit.mock.restore();
  for (const close of [false, true]) {
    let release;
    service.SaveBatchOutput = () => new Promise((resolve) => { release = resolve; });
    await store.getState().submit();
    await waitFor(() => !!release);
    if (close) store.getState().closeWorkspace(id);
    else await store.getState().cancel();
    release("/out/a.png");
    await delay(15);
    assert.equal(store.getState().isRunning, false);
    assert.equal(store.getState().batchResults.length, 0);
    assert.deepEqual(store.getState().runningJobMeta, {});
    assert.equal(toastTexts().some((text) => text.includes("批处理完成")), false);
  }
  assert.equal(requests.length, 2);
});

test("波次间切换和关闭其他工作区，未完成的任务仍在运行", () => {
  store.getState().newWorkspace("A");
  const id = store.getState().activeWorkspaceId;
  store.setState({ runningJobs: [], jobsCompleted: 1, jobsTotal: 3, isRunning: true });
  store.getState().newWorkspace("B");
  const other = store.getState().activeWorkspaceId;
  store.getState().switchWorkspace(id);
  assert.equal(store.getState().isRunning, true);
  store.getState().switchWorkspace(other);
  store.getState().closeWorkspace(other);
  assert.equal(store.getState().isRunning, true);
});

test("批处理用自身的分辨率计费和检查限额，手动图生图的分辨率不会泄漏", async () => {
  const profile = { id: "p", apiMode: "images", requestPolicy: "openai", imageModelID: "gpt-image-2.6-sunburst" };
  const pricing = { currency: "CNY", prices: { "profile:p": { "1K": 0.1, "4K": 1 } }, limits: { perRun: 5 } };
  bundle.saveUpstreamPricing(pricing);
  try {
    await store.getState().chooseBatchInputDir();
    const state = { ...store.getState(), profiles: [profile], activeProfileId: "p", size: "1024x1024", editAutoAspectResolution: "4k" };
    assert.equal(bundle.estimateCurrentRunCost(state, { images: 10 }).amount, 1);
    state.editAutoAspectResolution = "";
    state.batchProcess = { ...state.batchProcess, autoAspectResolution: "4k" };
    assert.equal(bundle.estimateCurrentRunCost(state, { images: 10 }).amount, 10);
    assert.ok(await bundle.runSpendHit(state, { images: 10 }));
    assert.doesNotMatch(bundle.renderFold(state), />4K</);
  } finally {
    bundle.saveUpstreamPricing({ currency: "CNY", prices: {} });
  }
});

test("换渠道批处理只发源图和提示词，按新渠道尺寸记历史，不再询问保存", async () => {
  await store.getState().chooseBatchInputDir();
  const saved = [];
  service.SaveBatchOutput = (_, path, dir) => saved.push([path, dir]);
  const paths = ["C:\\photo.png", "/root.png"];
  const profile = { id: "large", name: "大图", baseURL: "https://fixture.invalid", provider: "openai", apiMode: "images",
    requestPolicy: "openai", imageModelID: "gpt-image-2.6-sunburst", concurrencyLimit: 0 };
  storedKeys.set("profile:large", "key");
  store.setState({
    savePromptSuppressed: false, lastPayload: {}, profiles: [profile], size: "1024x1024",
    annotations: [{ id: "a", kind: "rect", x: 0, y: 0, width: 100, height: 100, color: "#f00" }],
    sources: [demoSources[0], { ...demoSources[1], role: "style" }],
    batchProcess: { ...store.getState().batchProcess, autoAspectResolution: "2k",
      discoveredSources: paths.map((path, index) => ({ ...demoSources[index], path, width: 1920, height: 1080 })) },
  });
  await bundle.retryWithProfile(store, "large");
  await waitFor(() => !store.getState().isRunning);
  assert.equal(requests.length, 2);
  assert.deepEqual(saved.sort(), paths.map((path) => [path, ""]).sort());
  for (const item of store.getState().history) {
    const request = requests[item.batchIndex];
    assert.equal(request.prompt, "fixture prompt");
    assert.deepEqual(request.imagePaths, [paths[item.batchIndex]]);
    assert.notEqual(request.size, "1024x1024");
    assert.equal(item.size, request.size);
  }
  assert.equal(store.getState().savePromptRequest, null);
  assert.equal(toastTexts().filter((text) => text.includes("批处理完成")).length, 1);
});

test("选择和刷新批处理同步工作区，提示栈只保留最近五条", async () => {
  store.getState().newWorkspace("A");
  await store.getState().chooseBatchInputFiles();
  assert.equal(store.getState().workspaces[0].batchProcess.discoveredSources.length, 2);
  await store.getState().chooseBatchInputDir();
  assert.equal(store.getState().workspaces[0].batchProcess.discoveredSources.length, 3);
  service.ListBatchInputImages = (directory) => ({ directory, images: demoSources.slice(1) });
  await store.getState().refreshBatchInputDir();
  assert.deepEqual(store.getState().workspaces[0].batchProcess, store.getState().batchProcess);
  for (let i = 0; i < 7; i++) baseline.pushToast(String(i), "info", 0);
  assert.deepEqual(toastTexts(), ["2", "3", "4", "5", "6"]);
});

test("工作台和结果网格按需加载图片", () => {
  const items = demoSources.map(({ name, path }) => ({ id: name, previewUrl: path, prompt: "demo" }));
  for (const html of bundle.renderResults(items)) {
    assert.equal(html.match(/loading="lazy"/g)?.length, 3);
    assert.doesNotMatch(html, /loading="eager"/);
  }
});

function loadList(lines) {
  const id = store.getState().activeWorkspaceId;
  store.setState({ prompt: "", promptLists: { [id]: { name: "demo.md", lines, completed: 0, failed: [] } } });
  return () => store.getState().promptLists[id];
}

test("提示词列表按顺序出图，历史和确认按实际展开的张数", async () => {
  const list = loadList(["海", "{山|花}", "海"]);
  store.setState({ batchCount: 2 });
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning);
  assert.match(confirmCalls[0].message, /3 条 · 每种组合 2 张 · 共 8 张/);
  assert.deepEqual(requests.map(r => r.prompt), ["海","海","山","山","花","花","海","海"]);
  assert.deepEqual(store.getState().history.map(r => r.prompt).reverse(), requests.map(r => r.prompt));
  assert.equal(list().completed, 3);
});

test("停止提示词列表不会启动下一条", async () => {
  mode = "hold";
  loadList(["一", "二"]);
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  await store.getState().cancel();
  await delay(30);
  assert.equal(requests.length, 1);
  assert.equal(store.getState().isRunning, false);
});

test("提示词列表只重画失败的行，重复行按位置区分", async () => {
  mode = "hold";
  const list = loadList(["猫", "猫", "狗"]);
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  mode = "success";
  emitLocalEvent(`error:${requests[0].requestedJobId}`, { message: "HTTP 503" });
  await waitFor(() => !store.getState().isRunning);
  assert.deepEqual(list().failed, [0]);
  await store.getState().submit({ retryPromptList: true });
  await waitFor(() => !store.getState().isRunning);
  assert.deepEqual(requests.map(r => r.prompt), ["猫", "猫", "狗", "猫"]);
  assert.deepEqual(list().failed, []);
});

test("提示词列表阻止循环、对比、批处理和超限的变量", async () => {
  loadList(["一", "二"]);
  for (const [patch, reason] of [
    [{ loopGeneration: { enabled: true } }, /循环/],
    [{ loopGeneration: { enabled: false }, compareEnabled: true }, /对比/],
    [{ compareEnabled: false, mode: "edit", editSourceMode: "batch", batchProcess: { enabled: true } }, /批处理/],
  ]) {
    store.setState(patch);
    await store.getState().submit();
    assert.match(store.getState().errorMessage, reason);
  }
  store.setState({ mode: "generate" });
  loadList(Array(17).fill("{红|蓝}"));
  await store.getState().submit();
  assert.match(store.getState().errorMessage, /32/);
  assert.equal(requests.length, 0);
});

test("提示词列表确认整轮花费，拒绝时不启动", async () => {
  loadList(["一", "二", "三"]);
  confirmAnswer = false;
  bundle.saveUpstreamPricing({ currency: "CNY", prices: { "profile:p": { "1K": 1 } }, limits: { perRun: 2 } });
  try {
    store.setState({ profiles: [{ id: "p", apiMode: "images", requestPolicy: "openai", imageModelID: "gpt-image-1" }],
      activeProfileId: "p", size: "1024x1024", batchCount: 2 });
    await store.getState().submit();
    assert.match(confirmCalls[0].message, /共 6 张 · 约 ¥6/);
    assert.equal(requests.length, 0);
  } finally {
    bundle.saveUpstreamPricing({ currency: "CNY", prices: {} });
  }
});

test("列表图生图复用同一组源图，切换工作区不影响余下任务", async () => {
  mode = "hold";
  store.getState().newWorkspace("甲");
  const id = store.getState().activeWorkspaceId;
  const list = loadList(["冬天", "夏天"]);
  store.setState({ mode: "edit", sources: [{ path: "/tmp/source.png", name: "source.png", size: 0 }] });
  await store.getState().submit();
  await waitFor(() => requests.length === 1);
  store.getState().newWorkspace("乙");
  assert.equal(store.getState().promptLists[store.getState().activeWorkspaceId], undefined);
  mode = "success";
  emitLocalEvent(`result:${requests[0].requestedJobId}`, {
    mode: "edit", prompt: requests[0].prompt, outputFormat: "png", imageB64: "AQID", savedPath: "/tmp/a.png",
  });
  await waitFor(() => list().completed === 2);
  assert.deepEqual(requests.map(r => r.imagePaths), [["/tmp/source.png"], ["/tmp/source.png"]]);
  store.getState().closeWorkspace(id);
  assert.equal(list(), undefined);
});

test("每行多张失败只计一次，整轮失败暂停后续队列", async () => {
  mode = "error";
  const list = loadList(["一", "二"]);
  store.setState({ batchCount: 2 });
  await store.getState().submit();
  store.setState({ prompt: "后续任务" });
  await store.getState().enqueueRun();
  await waitFor(() => !store.getState().isRunning);
  assert.deepEqual(list().failed, [0, 1]);
  assert.equal(requests.length, 4);
  assert.equal(store.getState().runQueuePaused[store.getState().activeWorkspaceId], true);
});
