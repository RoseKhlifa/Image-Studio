import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import React from "react";
import { act, create } from "react-test-renderer";

const h = React.createElement;
const fixture = {};
const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from "./src/platform/android/ui/contracts";
    export * from "./src/platform/android/ui/stream/Conversation";
    export * from "./src/platform/android/ui/stream/Viewer";
    export * from "./src/platform/android/ui/stream/CanvasScreen";
  ` },
  write: false, bundle: true, format: "cjs", platform: "node", external: ["react", "zustand"], jsx: "automatic",
  loader: { ".css": "empty", ".png": "dataurl", ".jpg": "dataurl" },
  plugins: [{ name: "conversation", setup(builder) {
    builder.onResolve({ filter: /\/(androidAgent|studioStore|studioStore\.runtime|AndroidCanvasWorkspace|host|saveResultImage|ImageServiceSetup)$/ },
      args => ({ path: args.path.split("/").pop(), namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: {
      androidAgent: `export const useAgent = Object.assign(fn=>fn({}),{setState(){}});
        export const cancelAgent=()=>{}, drawIntent=()=>{}, understand=text=>{fixture.state.sent=text};`,
      studioStore: "export const useStudioStore = Object.assign(fn => fn(fixture.state), {getState: () => fixture.state})",
      "studioStore.runtime": "export const ensureFullHistoryItem = item => fixture.load(item)",
      AndroidCanvasWorkspace: 'export const AndroidCanvasWorkspace = "canvas"',
      host: "export const ReadImageAsBase64 = async () => ''",
      saveResultImage: "export const saveGallery = async items => (fixture.saved = items).length",
      ImageServiceSetup: "export const openImageServiceSetup = () => { fixture.state.setupOpened = (fixture.state.setupOpened || 0) + 1; }",
    }[path] }));
  }}],
});
const mod = {};
new Function("require", "module", "fixture", bundle.outputFiles[0].text)(createRequire(import.meta.url), mod, fixture);
const { ChatContext, Conversation, Viewer, CanvasScreen, Actions } = mod.exports;
const first = { id: "a", size: "2048x2048", quality: "medium", savedPath: "/a", previewSlotIndex: 0 };
const second = { ...first, id: "b", savedPath: "/b", previewSlotIndex: 1 };
const turn = { sessionId: "one", id: "t", status: "done", prompt: "山", results: [first, first, second], failures: {} };
function mount(t, value = turn, options) {
  const state = fixture.state = {
    activeWorkspaceId: "w", sources: [], setField(key, v) { state[key] = v; },
    apiKey: "sk-test", activeProfileId: "p1", profiles: [{ id: "p1", baseURL: "https://a.test" }],
    pushToast() {}, showRawError(view) { state.raw = view; },
    runSlots: { w: { count: 4 } }, runningJobs: ["job"], jobsTotal: 4, jobsCompleted: 1,
    recentDurations: [], streamPreviews: {
      job: { jobId: "job", previewUrl: "/live", previewSlotIndex: 1 },
      stale: { jobId: "stale", previewUrl: "/other", previewSlotIndex: 3 },
    },
  };
  const chat = {
    turns: [value], current: "one", running: new Set(value.status === "running" ? ["one"] : []),
    retry(id) { state.retry = id; }, cancel() { state.cancelled = true; },
    rerun(item) { state.rerun = item; }, send() { state.sent = state.prompt; },
    async attach(item) { state.currentImage = item; state.sources = [{ path: item.savedPath }]; return true; },
  };
  const nav = { close() { delete state.layer; }, push(screen) { state.screen = screen; }, home() { state.home = true; }, show(layer) { state.layer = layer; } };
  let tree;
  function render(component = Conversation, item) {
    const node = h(ChatContext.Provider, { value: { chat, nav } }, h(component, { item }));
    act(() => { if (tree) tree.update(node); else tree = create(node, options); });
  }
  render();
  t.after(() => act(() => tree.unmount()));
  const click = label => act(async () => {
    const button = tree.root.findAllByType("button").find(b => b.props["aria-label"] === label || b.children.includes(label));
    assert.ok(button, label);
    await button.props.onClick();
  });
  const images = () => tree.root.findAllByType("img").map(i => i.props.src);
  return { chat, tree, state, render, click, images };
}

test("deduplication, target selection, save, rerun, more, edit and suggestions", async t => {
  const { tree, click, state } = mount(t, {...turn, agent:{summary:"山景", suggestions:["多一片云"]}});
  assert.equal(tree.root.findAllByProps({ className: "isc-tile" }).length, 2);
  await click("选择第 2 张");
  await click("保存全部 2 张");
  assert.deepEqual(fixture.saved, [first, second]);
  await click("再画一次");
  assert.equal(state.rerun, second);
  await click("更多");
  assert.equal(state.layer.item, second);
  await click("接着改");
  assert.equal(state.currentImage, second);
  await click("多一片云");
  assert.equal(state.sent, "多一片云");
  await click("查看第 2 张");
  assert.equal(state.screen.item, second);
});

test("live slots keep previews and failures local, cancellation retains late success", async t => {
  const { chat, tree, click, state, images, render } = mount(t, {
    ...turn, status: "running", at: Date.now(), results: [first], failures: { 2: "bad" }, rawPath: "/log",
  });
  assert.ok(images().includes("/live"));
  assert.ok(!images().includes("/other"));
  assert.equal(tree.root.findAllByProps({ className: "isc-wait" }).length, 1);
  await click("看看原因");
  assert.deepEqual(state.raw, { text: "bad", path: "/log" });
  await click("不画了");
  assert.ok(state.cancelled);
  chat.turns = [{ ...turn, status: "cancelled" }];
  render();
  assert.ok(!images().includes("/live"));
  await click("查看第 2 张");
  assert.equal(state.screen.item, second);
  chat.current = "two";
  render();
  assert.equal(tree.root.findAllByProps({ className: "isc-tile" }).length, 0);
});

test("raw failure opens the gate only on demand and retry addresses the turn", async t => {
  const { state, click } = mount(t, { ...turn, results: [], status: "failed", error: "HTTP 429", rawPath: "/raw" });
  assert.equal(state.raw, undefined);
  await click("看看原因");
  assert.deepEqual(state.raw, { text: "HTTP 429", path: "/raw" });
  await click("再试一次");
  assert.equal(state.retry, turn.id);
});

test("unconfigured suggestions, rerun and retry open setup without calling the store", async t => {
  const { state, click } = mount(t, {
    ...turn,
    status: "partial",
    error: "HTTP 500",
    agent: { summary: "山景", suggestions: ["多一片云"] },
  });
  state.apiKey = "";
  state.profiles = [];
  state.activeProfileId = "";
  state.prompt = "保留这段提示词";
  await click("多一片云");
  await click("再画一次");
  await click("再试一次");
  assert.equal(state.setupOpened, 3);
  assert.equal(state.sent, undefined);
  assert.equal(state.rerun, undefined);
  assert.equal(state.retry, undefined);
  assert.equal(state.currentImage, undefined);
  assert.equal(state.prompt, "保留这段提示词");
});

test("viewer ignores late loads, canvas guards the mask target and returns with draft", async t => {
  const { render, tree, click, state, images } = mount(t);
  const loads = {};
  fixture.load = item => new Promise(resolve => { loads[item.id] = resolve; });
  render(Viewer, first);
  render(Viewer, second);
  await act(async () => {
    loads.b({ ...second, fullUrl: "/full-b" });
    loads.a({ ...first, fullUrl: "/full-a" });
  });
  assert.ok(images().includes("/full-b") && !images().includes("/full-a"));
  state.maskTargetPath = first.savedPath;
  await click("局部重绘");
  assert.equal(state.screen, undefined);
  state.maskTargetPath = second.savedPath;
  await click("局部重绘");
  assert.equal(state.screen.kind, "canvas");
  render(CanvasScreen);
  const compose = tree.root.findByType("canvas").props.onGoCompose;
  state.maskTargetPath = first.savedPath;
  compose();
  assert.equal(state.home, undefined);
  state.maskTargetPath = second.savedPath;
  compose();
  assert.equal(state.home, true);
  assert.equal(state.maskTargetPath, second.savedPath);
});

test("more applies the selected parameters and restores mode from the tray", async t => {
  const { render, click, state } = mount(t);
  state.applyHistoryParams = item => { state.applied = item; };
  state.sources = [{ path: "/photo" }];
  render(Actions, second);
  await click("应用参数");
  assert.equal(state.applied, second);
  assert.equal(state.mode, "edit");
  assert.ok(state.home);
});

test("content resize only follows when the reader is near the bottom", t => {
  let resize, scroll;
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe() {}
    disconnect() {}
  };
  t.after(() => { delete globalThis.ResizeObserver; });
  const viewport = {
    scrollHeight: 1000, clientHeight: 400, scrollTop: 0,
    addEventListener(_, fn) { scroll = fn; }, removeEventListener() {},
  };
  mount(t, turn, { createNodeMock: () => ({ parentElement: viewport }) });
  viewport.scrollTop = 120;
  scroll();
  viewport.scrollHeight += 100;
  resize();
  assert.equal(viewport.scrollTop, 120);
  viewport.scrollTop = 690;
  scroll();
  viewport.scrollHeight += 100;
  resize();
  assert.equal(viewport.scrollTop, 1200);
});
