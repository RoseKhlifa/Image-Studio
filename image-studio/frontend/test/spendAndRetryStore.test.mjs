import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import "fake-indexeddb/auto";

// 跑真的 store：换渠道重试、预设绑定渠道、花费上限三件事都走 submit 那条真路径，
// 只有原生服务 window.go.backend.Service 是假的。搭法和 studioStoreWorkflow.test.mjs 一样。
const output = await mkdtemp(`${tmpdir()}/image-studio-spend-test-`);
await build({
  stdin: {
    contents: `export { useStudioStore } from "./src/state/studioStore.ts";
      export { emitLocalEvent } from "./src/platform/runtime/hostEvents.ts";
      export * as storage from "./src/lib/storage.ts";
      export * as runStore from "./src/lib/upstreamRunStore.ts";
      export * as pricing from "./src/lib/upstreamPricing.ts";
      export * as retry from "./src/state/retryWithProfile.ts";
      export * as uiConfirm from "./src/state/uiConfirm.ts";`,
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
let emitLocalEvent;
function startJob(options) {
  requests.push(options);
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
// 凭据管理器：profile:<id> → key。
const storedKeys = new Map();
globalThis.window = { runtime: {}, go: { backend: { Service: {
  Generate: startJob, Edit: startJob,
  Cancel(jobId) { emitLocalEvent(`error:${jobId}`, { message: "context canceled" }); },
  async GetStoredAPIKey(user) { return storedKeys.get(user) ?? ""; },
  async SetStoredAPIKey(user, key) { storedKeys.set(user, key); },
} } } };

const bundle = await import(pathToFileURL(`${output}/store.mjs`));
const { useStudioStore: store, storage, runStore, pricing, retry, uiConfirm } = bundle;
emitLocalEvent = bundle.emitLocalEvent;
const baseline = store.getState();

// 两个渠道：甲是当前的，乙用来换过去。
const twoProfiles = [
  {
    id: "a", name: "渠道甲", provider: "openai", apiMode: "images", requestPolicy: "openai",
    customHeaders: [{ name: "X-Relay", value: "demo-a" }],
    baseURL: "https://a.invalid", textModelID: "", imageModelID: "gpt-image-1", reasoningEffort: "xhigh",
    concurrencyLimit: 0, createdAt: 1, fallbackProfileId: "b",
  },
  {
    id: "b", name: "渠道乙", provider: "openai", apiMode: "images", requestPolicy: "openai",
    customHeaders: [{ name: "X-Relay", value: "demo-b" }],
    baseURL: "https://b.invalid", textModelID: "", imageModelID: "gpt-image-2", reasoningEffort: "xhigh",
    concurrencyLimit: 0, createdAt: 2,
  },
];

// store 里的确认框：测试环境没有 window.confirm，默认放行；要拦就在这里注册。
let confirmAnswers = [];
let confirmAsked = [];
let offConfirm = null;
function answerConfirmWith(answers) {
  confirmAnswers = [...answers];
  offConfirm = uiConfirm.registerUIConfirm((request) => {
    confirmAsked.push(request);
    return Promise.resolve(confirmAnswers.length > 0 ? confirmAnswers.shift() : true);
  });
}

test.beforeEach(async () => {
  for (const timer of timers) clearTimeout(timer);
  timers.clear(); requests.length = 0;
  mode = "success";
  storedKeys.clear();
  preferences.delete(pricing.UPSTREAM_PRICING_KEY);
  retry.clearRetryProfileTarget();
  confirmAnswers = []; confirmAsked = [];
  offConfirm?.(); offConfirm = null;
  await storage.clearHistoryStorage();
  await runStore.clearUpstreamRuns();
  store.setState({
    ...baseline, history: [], batchResults: [], toasts: [], runningJobs: [], runningJobMeta: {},
    apiKey: "key-a", baseURL: "https://a.invalid", prompt: "fixture prompt", apiMode: "images",
    imageModelID: "gpt-image-1", mode: "generate", batchCount: 1, savePromptSuppressed: true,
    size: "1024x1024", quality: "high",
    completionSound: { enabled: false, mode: "default", customName: "", customDataURL: "" },
    completionNotification: { enabled: false },
    pushToast(text, kind, ttl, action) {
      store.setState((state) => ({ toasts: [...state.toasts, { id: `toast-${state.toasts.length}-${text}`, text, kind, action }] }));
    },
  });
});
test.after(async () => {
  for (const timer of timers) clearTimeout(timer);
  offConfirm?.();
  await rm(output, { recursive: true, force: true });
});
async function waitFor(check) {
  const deadline = Date.now() + 4000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`store did not settle: ${store.getState().errorMessage}`);
    await delay(5);
  }
}

function toastTexts() {
  return store.getState().toasts.map((toast) => toast.text);
}

// ---------- 换渠道重试 ----------

test("换渠道重试用所选渠道的地址、模型和 Key，当前渠道不变", async () => {
  storedKeys.set("profile:b", "key-b");
  storedKeys.set("profile:a", "key-a");
  store.setState({ profiles: twoProfiles, activeProfileId: "a" });
  // 先失败一次，才有「上一次请求」可重试。
  mode = "error";
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && !!store.getState().lastPayload);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].baseURL, "https://a.invalid");

  mode = "success";
  await retry.retryWithProfile(store, "b");
  await waitFor(() => !store.getState().isRunning && store.getState().history.length === 1);

  // 这一次发给乙：地址、Key、模型都是乙的，而且不带备用上游。
  assert.equal(requests.length, 2);
  const sent = requests[1];
  assert.equal(sent.baseURL, "https://b.invalid");
  assert.equal(sent.apiKey, "key-b");
  assert.deepEqual(requests[0].customHeaders, twoProfiles[0].customHeaders);
  assert.deepEqual(sent.customHeaders, twoProfiles[1].customHeaders);
  assert.equal(sent.imageModelID, "gpt-image-2");
  assert.equal(sent.fallbackProfile, undefined);
  // 提示词、参数照搬上一次。
  assert.equal(sent.prompt, requests[0].prompt);
  assert.equal(sent.size, requests[0].size);
  assert.equal(sent.quality, requests[0].quality);

  // 当前选中的渠道没变，内存里的 Key 和地址也没变。
  const state = store.getState();
  assert.equal(state.activeProfileId, "a");
  assert.equal(state.apiKey, "key-a");
  assert.equal(state.baseURL, "https://a.invalid");
  assert.equal(state.imageModelID, "gpt-image-1");

  // 历史记录上的渠道和模型是实际用的乙。
  assert.deepEqual(
    [state.history[0].upstreamProfileId, state.history[0].upstreamName, state.history[0].upstreamModel],
    ["b", "渠道乙", "gpt-image-2"],
  );

  // 上游统计里这次请求也记在乙名下。
  let runs = [];
  for (let i = 0; i < 100 && runs.length < 2; i++) {
    runs = await runStore.loadUpstreamRuns(0);
    if (runs.length < 2) await delay(10);
  }
  const latest = runs.find((run) => run.profileId === "b");
  assert.ok(latest, "乙渠道应该有一条请求记录");
  assert.equal(latest.host, "b.invalid");
  assert.equal(latest.model, "gpt-image-2");
});

test("换渠道重试只管这一次：下一次提交又回到当前渠道", async () => {
  storedKeys.set("profile:b", "key-b");
  store.setState({ profiles: twoProfiles, activeProfileId: "a", lastPayload: { prompt: "x" } });
  await retry.retryWithProfile(store, "b");
  await waitFor(() => !store.getState().isRunning && requests.length === 1);
  assert.equal(requests[0].baseURL, "https://b.invalid");

  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 2);
  assert.equal(requests[1].baseURL, "https://a.invalid");
  assert.equal(requests[1].apiKey, "key-a");
});

test("所选渠道没有 Key 就不发，提示去配置", async () => {
  // 乙没存 Key。
  store.setState({ profiles: twoProfiles, activeProfileId: "a", lastPayload: { prompt: "x" } });
  await retry.retryWithProfile(store, "b");
  assert.equal(requests.length, 0);
  assert.equal(store.getState().isRunning, false);
  assert.ok(toastTexts().some((text) => /「渠道乙」还没有填 API Key/.test(text)));
  // 顺手把上游配置打开了。
  assert.equal(store.getState().upstreamModalOpen, true);
});

test("能换过去的渠道里不含当前这个，也不含没填地址的", () => {
  const withBlank = [...twoProfiles, { id: "c", name: "渠道丙", baseURL: "   " }];
  assert.deepEqual(
    retry.retryProfileCandidates(withBlank, "a").map((profile) => profile.id),
    ["b"],
  );
  assert.deepEqual(
    retry.retryProfileCandidates(withBlank, "b").map((profile) => profile.id),
    ["a"],
  );
});

// ---------- 预设绑定渠道 ----------

test("应用带渠道的预设时同时切换出图渠道", async () => {
  storedKeys.set("profile:b", "key-b");
  store.setState({ profiles: twoProfiles, activeProfileId: "a", presets: [], batchCount: 1 });
  // 存一条绑着乙的预设。
  const id = store.getState().savePreset("终稿档", "b");
  assert.ok(id);
  assert.equal(store.getState().presets[0].profileId, "b");

  store.getState().applyPreset(id);
  await waitFor(() => store.getState().activeProfileId === "b");
  const state = store.getState();
  // 和在渠道菜单里切一样：地址、模型、Key 都跟过去了。
  assert.equal(state.baseURL, "https://b.invalid");
  assert.equal(state.imageModelID, "gpt-image-2");
  assert.equal(state.apiKey, "key-b");
  assert.ok(toastTexts().some((text) => /渠道切到「渠道乙」/.test(text)));
});

test("不绑定渠道的预设只应用参数", async () => {
  store.setState({ profiles: twoProfiles, activeProfileId: "a", presets: [], batchCount: 3 });
  const id = store.getState().savePreset("草图档");
  assert.equal(store.getState().presets[0].profileId, undefined);
  store.setState({ batchCount: 1 });
  store.getState().applyPreset(id);
  assert.equal(store.getState().batchCount, 3);
  assert.equal(store.getState().activeProfileId, "a");
});

test("绑定的渠道被删掉时只应用参数，并且说一声", async () => {
  store.setState({
    profiles: [twoProfiles[0]],
    activeProfileId: "a",
    presets: [{
      id: "pre1", name: "终稿档", size: "1024x1024", quality: "low", negativePrompt: "",
      batchCount: 4, profileId: "gone",
    }],
  });
  store.getState().applyPreset("pre1");
  const state = store.getState();
  // 参数应用了。
  assert.equal(state.batchCount, 4);
  assert.equal(state.quality, "low");
  // 渠道没动。
  assert.equal(state.activeProfileId, "a");
  assert.ok(state.toasts.some((toast) => toast.kind === "warn" && /绑定的渠道已经删掉了/.test(toast.text)));
});

test("改预设时能换绑和解绑，存进 localStorage", () => {
  store.setState({ profiles: twoProfiles, activeProfileId: "a", presets: [] });
  const id = store.getState().savePreset("档", "a");
  store.getState().updatePreset(id, { profileId: "b" });
  assert.equal(store.getState().presets[0].profileId, "b");
  assert.equal(JSON.parse(preferences.get("gptcodex.presets"))[0].profileId, "b");
  // 空字符串 = 解绑。
  store.getState().updatePreset(id, { profileId: "" });
  assert.equal(store.getState().presets[0].profileId, undefined);
  // 不传就不动。
  store.getState().updatePreset(id, { profileId: "b" });
  store.getState().updatePreset(id, { batchCount: 2 });
  assert.equal(store.getState().presets[0].profileId, "b");
  assert.equal(store.getState().presets[0].batchCount, 2);
});

test("覆盖预设时沿用原来的绑定，传了才改", () => {
  store.setState({ profiles: twoProfiles, activeProfileId: "a", presets: [], batchCount: 1 });
  const id = store.getState().savePreset("档", "b");
  store.setState({ batchCount: 5 });
  // 不传绑定：参数更新，绑定保留。
  store.getState().overwritePreset(id);
  assert.equal(store.getState().presets[0].batchCount, 5);
  assert.equal(store.getState().presets[0].profileId, "b");
  // 传空字符串：解绑。
  store.getState().overwritePreset(id, "");
  assert.equal(store.getState().presets[0].profileId, undefined);
});

// ---------- 花费上限 ----------

function setPricing(limits, prices = { "profile:a": { "1K": 1 }, "profile:b": { "1K": 2 } }) {
  pricing.saveUpstreamPricing({ currency: "CNY", prices, limits });
}

test("没设上限时不拦也不问", async () => {
  setPricing({});
  store.setState({ profiles: twoProfiles, activeProfileId: "a", batchCount: 3 });
  answerConfirmWith([false]);
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 3);
  assert.deepEqual(confirmAsked, []);
});

test("没设单价时不拦也不问", async () => {
  setPricing({ perRun: 0.01 }, {});
  store.setState({ profiles: twoProfiles, activeProfileId: "a", batchCount: 2 });
  answerConfirmWith([false]);
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 2);
  assert.deepEqual(confirmAsked, []);
});

test("单次预计超过上限先确认，取消就不发", async () => {
  // 甲 1K 一张 ¥1，三张 ¥3 > 上限 ¥2。
  setPricing({ perRun: 2 });
  store.setState({ profiles: twoProfiles, activeProfileId: "a", batchCount: 3 });
  answerConfirmWith([false]);
  await store.getState().submit();
  assert.equal(requests.length, 0);
  assert.equal(store.getState().isRunning, false);
  assert.equal(confirmAsked.length, 1);
  assert.equal(confirmAsked[0].title, "这次花费超过上限");
  assert.match(confirmAsked[0].message, /这次预计约 ¥3\.00，超过你设的单次上限 ¥2\.00/);

  // 确认了就照常发。
  confirmAsked = [];
  answerConfirmWith([true]);
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 3);
  assert.equal(confirmAsked.length, 1);
});

test("没超过单次上限时不问", async () => {
  setPricing({ perRun: 5 });
  store.setState({ profiles: twoProfiles, activeProfileId: "a", batchCount: 3 });
  answerConfirmWith([false]);
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 3);
  assert.deepEqual(confirmAsked, []);
});

test("今天已花加上这次超过当天上限才问，失败的不算钱", async () => {
  setPricing({ daily: 3 });
  store.setState({ profiles: twoProfiles, activeProfileId: "a", batchCount: 1 });
  // 先成功出两张（今天已花 ¥2），再失败一张（不算钱）。
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 1);
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 2);
  mode = "error";
  await store.getState().submit();
  await waitFor(() => !store.getState().isRunning && requests.length === 3);
  mode = "success";
  // 等统计落盘：成功的两条进去了，失败那条不计钱。
  let runs = [];
  for (let i = 0; i < 100; i++) {
    runs = await runStore.loadUpstreamRuns(0);
    if (runs.filter((run) => run.outcome === "success").length >= 2) break;
    await delay(10);
  }
  assert.equal(runs.filter((run) => run.outcome === "success").length, 2);

  // 今天已花 ¥2 + 这次 ¥2 = ¥4 > ¥3：要问。
  store.setState({ batchCount: 2 });
  answerConfirmWith([false]);
  await store.getState().submit();
  assert.equal(requests.length, 3);
  assert.equal(confirmAsked.length, 1);
  assert.equal(confirmAsked[0].title, "今天花费超过上限");
  assert.match(confirmAsked[0].message, /今天已花约 ¥2\.00，这次预计约 ¥2\.00，加起来超过你设的当天上限 ¥3\.00/);
});

test("skipConfirm 跳过检查（生成队列入队时已经问过）", async () => {
  setPricing({ perRun: 1 });
  store.setState({ profiles: twoProfiles, activeProfileId: "a", batchCount: 3 });
  answerConfirmWith([false]);
  await store.getState().submit({ skipConfirm: true });
  await waitFor(() => !store.getState().isRunning && requests.length === 3);
  assert.deepEqual(confirmAsked, []);
});

test("提示词变量按展开后的总张数估价，和变量那句并成一个确认框", async () => {
  // 一张 ¥1，张数 1，但 3 × 2 种组合一共 6 张：¥6 > ¥2。
  setPricing({ perRun: 2 });
  store.setState({ profiles: twoProfiles, activeProfileId: "a", batchCount: 1, prompt: "{红|蓝|绿}色的{猫|狗}" });
  answerConfirmWith([false]);
  await store.getState().submit();
  assert.equal(requests.length, 0);
  // 只问了一次：花费超限为主，变量张数那句放在前面一起说。
  assert.equal(confirmAsked.length, 1);
  assert.equal(confirmAsked[0].title, "这次花费超过上限");
  assert.match(confirmAsked[0].message, /^这次会按 6 种组合各出 1 张，共 6 张。这次预计约 ¥6\.00/);
});

test("换渠道重试按所选渠道的单价估，超了也要确认", async () => {
  storedKeys.set("profile:b", "key-b");
  // 乙一张 ¥2 > 上限 ¥1.5；甲一张 ¥1 不超。
  setPricing({ perRun: 1.5 });
  store.setState({ profiles: twoProfiles, activeProfileId: "a", batchCount: 1, lastPayload: { prompt: "x" } });
  answerConfirmWith([false]);
  await retry.retryWithProfile(store, "b");
  assert.equal(requests.length, 0);
  assert.equal(confirmAsked.length, 1);
  assert.match(confirmAsked[0].message, /这次预计约 ¥2\.00/);
});
