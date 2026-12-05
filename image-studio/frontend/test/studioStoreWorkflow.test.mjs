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
      export * as runStore from "./src/lib/upstreamRunStore.ts";`,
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
          mode: "generate", prompt: options.prompt, outputFormat: "png", imageB64: "AQID",
          savedPath: `/tmp/fixture-${options.requestedJobId}.png`,
        });
      }
    }, 8);
    timers.add(timer);
  }
  return { jobId: options.requestedJobId };
}
let probeError = "";
globalThis.window = { runtime: {}, go: { backend: { Service: {
  Generate: startJob, Edit: startJob,
  Cancel(jobId) { emitLocalEvent(`error:${jobId}`, { message: "context canceled" }); },
  async ProbeUpstream() { throw new Error(probeError); },
} } } };

const bundle = await import(pathToFileURL(`${output}/store.mjs`));
const { useStudioStore: store, storage, runStore } = bundle;
emitLocalEvent = bundle.emitLocalEvent;
const baseline = store.getState();
test.beforeEach(async () => {
  for (const timer of timers) clearTimeout(timer);
  timers.clear(); requests.length = 0; sounds.length = 0; notifications.length = 0;
  mode = "success"; active = 0; peak = 0;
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
