import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import "fake-indexeddb/auto";

// 跑真实 store 的直译链路，只把原生服务换成假的。打包和假宿主的搭法照
// studioStoreWorkflow.test.mjs。
const output = await mkdtemp(`${tmpdir()}/image-studio-translate-test-`);
await build({
  stdin: {
    contents: `export { useStudioStore } from "./src/state/studioStore.ts";`,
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

// 假 AI 渠道：记下每次 OptimizePrompt 收到的参数，按 reply 返回译文。
// Generate / Edit 只为了让宿主被认成桌面（本地内核），直译不会用到它们。
const optimizeCalls = [];
let reply = "a cat";
let failure = "";
globalThis.window = { runtime: {}, go: { backend: { Service: {
  Generate() { throw new Error("本测试不生图"); },
  Edit() { throw new Error("本测试不生图"); },
  async OptimizePrompt(options) {
    optimizeCalls.push(options);
    if (failure) throw new Error(failure);
    return reply;
  },
  async GetStoredAPIKey(user) { return user === "profile:ai-1" ? "sk-fixture" : ""; },
} } } };

const { useStudioStore: store } = await import(pathToFileURL(`${output}/store.mjs`));
const baseline = store.getState();

const AI_PROFILE = {
  id: "ai-1",
  name: "测试渠道",
  provider: "openai",
  apiMode: "images",
  responsesTransport: "sse",
  requestPolicy: "openai",
  baseURL: "https://fixture.invalid",
  textModelID: "gpt-6-sol",
  imageModelID: "gpt-image-1",
  reasoningEffort: "xhigh",
  concurrencyLimit: 0,
  createdAt: 1,
};

test.beforeEach(() => {
  optimizeCalls.length = 0;
  reply = "a cat";
  failure = "";
  store.setState({
    ...baseline,
    toasts: [],
    profiles: [AI_PROFILE],
    activeProfileId: AI_PROFILE.id,
    aiProfileId: "",
    mode: "generate",
    prompt: "一只猫",
    promptTranslation: null,
    savePromptSuppressed: true,
    pushToast(text, kind) {
      store.setState((state) => ({ toasts: [...state.toasts, { id: `toast-${state.toasts.length}`, text, kind }] }));
    },
  });
});

test.after(async () => {
  await rm(output, { recursive: true, force: true });
});

test("中文提示词直译成英文，请求带上任务和目标语言", async () => {
  await store.getState().translatePrompt();
  assert.equal(optimizeCalls.length, 1);
  assert.equal(optimizeCalls[0].task, "translate");
  assert.equal(optimizeCalls[0].targetLanguage, "en");
  assert.equal(optimizeCalls[0].prompt, "一只猫");
  assert.equal(optimizeCalls[0].textModelID, "gpt-6-sol");
  // 直译只看文字，一张源图都不发。
  assert.deepEqual(optimizeCalls[0].imagePaths, []);
  assert.equal(optimizeCalls[0].imagePath, "");
  assert.equal(store.getState().prompt, "a cat");
  assert.equal(store.getState().isTranslatingPrompt, false);
  assert.deepEqual(store.getState().promptTranslation, { before: "一只猫", after: "a cat" });
  assert.ok(store.getState().toasts.some((toast) => toast.text === "已译成英文" && toast.kind === "success"));
});

test("英文提示词直译成中文", async () => {
  store.setState({ prompt: "a cat wearing sunglasses" });
  reply = "一只戴墨镜的猫";
  await store.getState().translatePrompt();
  assert.equal(optimizeCalls[0].targetLanguage, "zh");
  assert.equal(store.getState().prompt, "一只戴墨镜的猫");
  assert.ok(store.getState().toasts.some((toast) => toast.text === "已译成中文"));
});

test("切回原文换回直译前的文字，入口只能用一次", async () => {
  await store.getState().translatePrompt();
  assert.equal(store.getState().prompt, "a cat");
  store.getState().restorePromptTranslation();
  assert.equal(store.getState().prompt, "一只猫");
  assert.equal(store.getState().promptTranslation, null);
  // 再点一次不该把译文又换回来。
  store.getState().restorePromptTranslation();
  assert.equal(store.getState().prompt, "一只猫");
});

test("改了提示词之后切回原文的入口就没用了", async () => {
  await store.getState().translatePrompt();
  store.getState().setField("prompt", "a cat on a sofa");
  // 输入框不再是译文：入口消失，强行调用也不动提示词。
  store.getState().restorePromptTranslation();
  assert.equal(store.getState().prompt, "a cat on a sofa");

  // 换成历史提示词、再优化一次等等走的也是同一条判断。
  store.setState({ prompt: "另一条提示词" });
  store.getState().restorePromptTranslation();
  assert.equal(store.getState().prompt, "另一条提示词");
});

test("上游没返回东西或者报错时提示词不动", async () => {
  reply = "   ";
  await store.getState().translatePrompt();
  assert.equal(store.getState().prompt, "一只猫");
  assert.equal(store.getState().promptTranslation, null);
  assert.ok(store.getState().toasts.some((toast) => toast.kind === "error" && /直译失败/.test(toast.text)));

  store.setState({ toasts: [] });
  failure = "上游返回 HTTP 503";
  await store.getState().translatePrompt();
  assert.equal(store.getState().prompt, "一只猫");
  assert.equal(store.getState().promptTranslation, null);
  assert.match(store.getState().errorMessage, /直译失败:上游返回 HTTP 503/);
});

test("提示词为空、没有可用 AI 渠道时不发请求", async () => {
  store.setState({ prompt: "   " });
  await store.getState().translatePrompt();
  assert.equal(optimizeCalls.length, 0);
  assert.ok(store.getState().toasts.some((toast) => toast.text === "先输入 prompt"));

  store.setState({ toasts: [], prompt: "一只猫", profiles: [{ ...AI_PROFILE, provider: "google" }] });
  await store.getState().translatePrompt();
  assert.equal(optimizeCalls.length, 0);
  assert.equal(store.getState().prompt, "一只猫");
});

test("默认的 AI 优化不带任务字段，行为没变", async () => {
  reply = "一只戴着墨镜的猫，背景是霓虹夜景";
  await store.getState().optimizePrompt();
  assert.equal(optimizeCalls.length, 1);
  assert.equal(optimizeCalls[0].task, undefined);
  assert.equal(optimizeCalls[0].targetLanguage, undefined);
  assert.equal(store.getState().prompt, reply);
  // 优化不会留下「切回原文」的入口。
  assert.equal(store.getState().promptTranslation, null);
});
