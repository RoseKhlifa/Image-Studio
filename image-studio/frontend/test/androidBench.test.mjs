import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { build } from "esbuild";
import React from "react";
import { act, create } from "react-test-renderer";

const require = createRequire(import.meta.url);
const h = React.createElement;

function setupDOM(width = 390, height = 844) {
  globalThis.document = {
    documentElement: { dataset: {}, classList: { contains: () => false }, style: { setProperty() {}, removeProperty() {} } },
    querySelector: () => null,
  };
  globalThis.window = {
    location: { search: "" },
    innerWidth: width,
    innerHeight: height,
    addEventListener() {},
    removeEventListener() {},
    setInterval: () => 1,
    clearInterval() {},
    setTimeout: (fn) => {
      // Only defer zero-delay micro-callbacks; keep 500ms long-press timers inert.
      return 1;
    },
    clearTimeout() {},
  };
}

async function bundleBench() {
  const result = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        export { AndroidChatShell } from "./src/platform/android/ui/AndroidChatShell";
        export { BenchScreen } from "./src/platform/android/ui/bench/BenchScreen";
        export { ChatContext } from "./src/platform/android/ui/contracts";
        export { createStack } from "./src/platform/android/ui/nav/stack";
      `,
    },
    write: false,
    bundle: true,
    format: "cjs",
    platform: "node",
    packages: "external",
    loader: { ".css": "empty", ".png": "dataurl", ".jpg": "dataurl", ".svg": "dataurl" },
    jsx: "automatic",
    define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: "android", VITE_ANDROID_CHAT: "1" }) },
    plugins: [
      {
        name: "bench-fixture",
        setup(builder) {
          builder.onResolve(
            {
              filter:
                /\/(studioStore|context|AndroidCanvasStage|Conversation|Viewer|CanvasScreen|AgentSetup|androidAgent|SessionList|Gallery|chatBridge|LayerHost|sessions|Composer|ReferenceTray|ParameterChips|ParameterSheet|useThemeColor|useParameters|studioStore\.images|images|pages)$/,
            },
            (args) => {
              const name = args.path.split("/").pop();
              if (name === "studioStore.images") return { path: "studioStoreImages", namespace: "mock" };
              return { path: name, namespace: "mock" };
            },
          );
          builder.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({
            contents: {
              studioStore: `
                export const useStudioStore = Object.assign(
                  (selector) => (typeof selector === "function" ? selector(fixture.store) : fixture.store),
                  {
                    getState: () => fixture.store,
                    getInitialState: () => fixture.store,
                    setState: (patch) => Object.assign(fixture.store, typeof patch === "function" ? patch(fixture.store) : patch),
                  },
                );
              `,
              studioStoreImages: `
                export const createImageActions = () => ({ selectSourceImage: async () => {} });
              `,
              context: `export const usePlatform = () => ({ androidWidthClass: window.innerWidth >= 840 ? "expanded" : "compact" });`,
              AndroidCanvasStage: `export const AndroidCanvasStage = () => React.createElement("android-canvas-stage");`,
              Conversation: `export const Conversation = () => React.createElement("conversation");`,
              Viewer: `
                export const Viewer = () => React.createElement("viewer");
                export const Actions = (p) => React.createElement("actions", { itemId: p.item?.id });
                export const useResultActions = () => fixture.actions;
              `,
              CanvasScreen: `export const CanvasScreen = () => React.createElement("canvas-screen");`,
              AgentSetup: `export const AgentSetup = () => React.createElement("agent-setup"); export const openAgentSetup = () => {};`,
              pages: `export const SettingsPages = () => null; export const openSettingsPage = () => {}; export const openAppearancePage = () => {};`,
              androidAgent: `export const agentVerified = () => false;`,
              SessionList: `export const SessionList = (p) => React.createElement("session-list", p);`,
              Gallery: `export const Gallery = () => React.createElement("gallery");`,
              sessions: `export const useSessions = () => fixture.chat;`,
              chatBridge: `export const chatBridge = { pick: async () => [], bind: () => () => {} };`,
              LayerHost: `export const LayerHost = (p) => p.children;`,
              Composer: `export const Composer = () => React.createElement("composer");`,
              ReferenceTray: `export const ReferenceTray = () => React.createElement("tray");`,
              ParameterChips: `export const ParameterChips = () => React.createElement("chips");`,
              ParameterSheet: `export const ParameterSheet = () => React.createElement("param-sheet");`,
              useThemeColor: `export const useApplyThemeColor = () => {};`,
              useParameters: `export const useParameters = () => ({ sizeLabel: "1:1 · 2K", quality: "medium", countLabel: "1 张", aspects: [], activeAspect: "1:1", following: false });`,
              images: `
                export const useBlobURL = () => null;
                export const historyPreviewSrc = (item) => item?.previewUrl || "";
                export const historyFullSrc = (item) => item?.fullUrl || item?.previewUrl || "";
                export const sortHistoryItemsByCreatedAtAsc = (items) => [...(items || [])];
              `,
            }[path],
          }));
        },
      },
    ],
  });
  const mod = { exports: {} };
  const fixture = {};
  new Function("module", "exports", "require", "fixture", "React", result.outputFiles[0].text)(
    mod,
    mod.exports,
    (id) => (id === "lucide-react" ? new Proxy({}, { get: () => "icon" }) : require(id)),
    fixture,
    React,
  );
  return { ...mod.exports, fixture };
}

function makeStore(calls, overrides = {}) {
  const store = {
    profiles: [{ id: "p1", name: "主号", baseURL: "https://a.test", imageModelID: "gpt-image-2.6" }],
    activeProfileId: "p1",
    aiProfileId: "",
    apiKey: "sk-test",
    imageModelID: "gpt-image-2.6",
    provider: "openai",
    batchProcess: { enabled: false },
    currentImage: {
      id: "img-1",
      prompt: "橘猫",
      mode: "edit",
      size: "2048x2048",
      quality: "medium",
      createdAt: 1000,
      savedPath: "/tmp/cat.png",
      previewUrl: "data:image/png;base64,AA==",
    },
    sources: [{ path: "/tmp/cat.png", name: "cat.png", size: 100, previewUrl: "data:image/png;base64,AA==" }],
    mode: "edit",
    prompt: "把草帽换成红色的贝雷帽",
    size: "2048x2048",
    quality: "medium",
    outputFormat: "png",
    tool: "pan",
    brushSize: 42,
    brushMode: "paint",
    annotationKind: "rect",
    annotationColor: "#ff4d4f",
    annotations: [],
    maskDataURL: null,
    maskVisible: true,
    maskOpacity: 0.45,
    strokes: [],
    undoStack: [{ label: "stroke" }],
    redoStack: [],
    compareB: null,
    fullscreen: false,
    settingsOpen: false,
    viewZoom: 0.86,
    isRunning: false,
    runningJobs: [],
    jobsTotal: 0,
    jobsCompleted: 0,
    lastLogLine: "",
    recentDurations: [12],
    progress: null,
    streamPreviews: {},
    activeWorkspaceId: "ws-1",
    batchResults: [],
    resultGridOpen: false,
    isOptimizingPrompt: false,
    isInferringPrompt: false,
    errorMessage: null,
    setField(key, value) {
      calls.push(["setField", key, value]);
      store[key] = value;
    },
    setCompareB(item) {
      calls.push(["setCompareB", item?.id ?? null]);
      store.compareB = item;
    },
    compareSourceOnCanvas: async (idx) => { calls.push(["compareSource", idx]); },
    toggleFullscreen: async () => { calls.push(["toggleFullscreen"]); store.fullscreen = !store.fullscreen; },
    setFullscreen: async (v) => { calls.push(["setFullscreen", v]); store.fullscreen = v; },
    activateMaskTool: async () => { calls.push(["activateMaskTool"]); store.tool = "mask"; return true; },
    invertMask: async () => { calls.push(["invertMask"]); },
    fillMask: async () => { calls.push(["fillMask"]); },
    resetMask: () => { calls.push(["resetMask"]); },
    importMaskImage: async () => { calls.push(["importMaskImage"]); },
    clearAnnotations: () => { calls.push(["clearAnnotations"]); },
    undo: () => { calls.push(["undo"]); },
    redo: () => { calls.push(["redo"]); },
    rotateCurrent: async (deg) => { calls.push(["rotateCurrent", deg]); },
    flipCurrent: async (h) => { calls.push(["flipCurrent", h]); },
    saveCurrentImageAs: async () => { calls.push(["saveCurrentImageAs"]); },
    openResultDetail: async (item) => { calls.push(["openResultDetail", item.id]); },
    reorderSources: (from, to) => { calls.push(["reorderSources", from, to]); },
    removeSource: (idx) => { calls.push(["removeSource", idx]); },
    clearSources: () => { calls.push(["clearSources"]); },
    viewSourceOnCanvas: async (idx) => { calls.push(["viewSourceOnCanvas", idx]); },
    selectBatchResult: async (item) => { calls.push(["selectBatchResult", item.id]); store.currentImage = item; },
    optimizePrompt: async () => { calls.push(["optimizePrompt"]); },
    pushToast: (msg, kind) => { calls.push(["toast", msg, kind]); },
    ...overrides,
  };
  return store;
}

function makeChat(calls, historyItems = []) {
  return {
    ready: true,
    busy: false,
    current: "s-bench",
    sessions: [{ id: "s-bench", title: "橘猫 · 局部重画", mode: "bench", createdAt: 1000, updatedAt: 2000 }],
    turns: [],
    mode: "bench",
    setMode() {},
    currentMode: () => "bench",
    running: new Set(),
    revision: 1,
    init: async () => {},
    activate: async () => true,
    rename() {},
    pin() {},
    send: async () => { calls.push(["chat.send"]); },
    retry: async () => {},
    rerun: async () => {},
    attach: async () => true,
    append: (imgs) => { calls.push(["chat.append", imgs.length]); },
    cancel: async () => { calls.push(["chat.cancel"]); },
    query: async (q) => {
      calls.push(["chat.query", q.mode, q.offset, q.limit]);
      const filtered = q.mode === "all" ? historyItems : historyItems.filter((i) => i.mode === q.mode);
      return {
        items: filtered.slice(q.offset, q.offset + q.limit),
        total: filtered.length,
        complete: true,
      };
    },
  };
}

function textOf(node) {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node) return "";
  if (Array.isArray(node.children)) return node.children.map(textOf).join("");
  return "";
}

test("bench session renders BenchScreen without Composer or ChatHeader", async () => {
  setupDOM(390, 844);
  const { fixture, AndroidChatShell } = await bundleBench();
  const calls = [];
  fixture.store = makeStore(calls);
  fixture.chat = makeChat(calls);
  fixture.actions = { save: async (item) => calls.push(["save", item.id]) };

  let tree;
  await act(async () => {
    tree = create(h(AndroidChatShell, { ready: true }, null));
  });

  assert.equal(tree.root.findAllByType("composer").length, 0);
  assert.equal(tree.root.findAllByType("conversation").length, 0);
  assert.equal(tree.root.findAllByType("android-canvas-stage").length, 1);
  assert.ok(tree.root.findByProps({ "aria-label": "打开列表" }));
  assert.ok(tree.root.findByProps({ "aria-label": "保存" }));
  assert.ok(tree.root.findByProps({ "aria-label": "参数设置" }));

  await act(async () => tree.unmount());
});

test("tool switching, mask sub-row, provider mask disable note, and generate calls chat.send", async () => {
  setupDOM(390, 844);
  const { fixture, BenchScreen, ChatContext, createStack } = await bundleBench();
  const calls = [];
  fixture.store = makeStore(calls);
  fixture.chat = makeChat(calls);
  fixture.actions = { save: async (item) => calls.push(["save", item.id]) };
  const stack = createStack(() => fixture.store);
  const render = () =>
    h(
      ChatContext.Provider,
      { value: { width: "compact", nav: stack.read(), chat: fixture.chat, bridge: { pick: async () => [], bind: () => () => {} } } },
      h(BenchScreen),
    );

  let tree;
  await act(async () => {
    tree = create(render());
  });

  // Mask sub-row is hidden while in pan mode.
  assert.equal(tree.root.findAllByProps({ "aria-label": "蒙版工具选项" }).length, 0);

  // Switch to mask tool -> activateMaskTool runs and mask sub-row appears.
  const maskBtn = tree.root.findAllByType("button").find((b) => textOf(b).includes("蒙版"));
  assert.ok(maskBtn);
  await act(async () => {
    await maskBtn.props.onClick();
  });
  await act(async () => tree.update(render()));
  assert.ok(calls.some((c) => c[0] === "activateMaskTool"));
  assert.equal(tree.root.findAllByProps({ "aria-label": "蒙版工具选项" }).length, 1);

  // Brush slider & paint/erase/invert controls work.
  const slider = tree.root.findByProps({ "aria-label": "笔刷大小" });
  await act(async () => slider.props.onChange({ target: { value: "64" } }));
  assert.ok(calls.some((c) => c[0] === "setField" && c[1] === "brushSize" && c[2] === 64));

  const erasePill = tree.root.findAllByProps({ className: "isc-bench-pill" }).find((b) => textOf(b) === "擦");
  await act(async () => erasePill.props.onClick());
  assert.ok(calls.some((c) => c[0] === "setField" && c[1] === "brushMode" && c[2] === "erase"));

  // Switch to text annotation tool -> sets annotationKind = text and tool = annotate.
  const textBtn = tree.root.findAllByType("button").find((b) => textOf(b).includes("文字"));
  await act(async () => textBtn.props.onClick());
  await act(async () => tree.update(render()));
  assert.ok(calls.some((c) => c[0] === "setField" && c[1] === "annotationKind" && c[2] === "text"));
  assert.ok(calls.some((c) => c[0] === "setField" && c[1] === "tool" && c[2] === "annotate"));

  // Generate button calls chat.send; Enter does not send (no keydown send handler).
  const textarea = tree.root.findByProps({ "aria-label": "画面描述" });
  assert.equal(textarea.props.onKeyDown, undefined);
  const goBtn = tree.root.findByProps({ className: "isc-bench-go" });
  await act(async () => goBtn.props.onClick());
  assert.ok(calls.some((c) => c[0] === "chat.send"));

  // Provider that does not support mask disables mask button and renders note.
  fixture.store.provider = "google";
  await act(async () => tree.update(render()));
  const disabledMaskBtn = tree.root.findAllByType("button").find((b) => textOf(b).includes("蒙版"));
  assert.equal(disabledMaskBtn.props.disabled, true);
  assert.equal(tree.root.findAllByProps({ role: "note" }).length, 1);

  await act(async () => tree.unmount());
});

test("history sheet puts item on canvas, long-press opens actions, and back closes one layer at a time", async () => {
  setupDOM(390, 844);
  const { fixture, BenchScreen, ChatContext, createStack } = await bundleBench();
  const calls = [];
  const items = [
    { id: "h1", prompt: "猫 1", mode: "edit", size: "2048x2048", quality: "medium", createdAt: 2000, previewUrl: "u1" },
    { id: "h2", prompt: "山 2", mode: "generate", size: "2048x2048", quality: "high", createdAt: 1000, previewUrl: "u2" },
  ];
  fixture.store = makeStore(calls);
  fixture.chat = makeChat(calls, items);
  fixture.actions = { save: async () => {} };
  const stack = createStack(() => fixture.store);
  const render = () =>
    h(
      ChatContext.Provider,
      { value: { width: "compact", nav: stack.read(), chat: fixture.chat, bridge: { pick: async () => [], bind: () => () => {} } } },
      h(BenchScreen),
    );

  let tree;
  await act(async () => {
    tree = create(render());
  });

  // Open history sheet.
  const histBtn = tree.root.findByProps({ className: "isc-bench-hist" });
  await act(async () => histBtn.props.onClick());
  await act(async () => {});
  assert.equal(tree.root.findAllByProps({ "aria-label": "这张画布的历史" }).length, 1);
  assert.equal(tree.root.findAllByProps({ className: "isc-bench-ht" }).length, 2);

  // Filter to 文生图.
  const genTab = tree.root.findAllByType("button").find((b) => textOf(b) === "文生图");
  await act(async () => genTab.props.onClick());
  await act(async () => {});
  assert.equal(tree.root.findAllByProps({ className: "isc-bench-ht" }).length, 1);

  // Long-press (contextMenu) opens shell actions layer; first back closes actions, second back closes history sheet.
  const tile = tree.root.findByProps({ className: "isc-bench-ht" });
  await act(async () => tile.props.onContextMenu({ preventDefault() {} }));
  assert.equal(stack.read().layer?.kind, "actions");
  assert.equal(stack.read().layer?.item.id, "h2");

  // Back #1: closes actions layer; history sheet stays open.
  await act(async () => {
    assert.equal(stack.read().back(), true);
  });
  await act(async () => tree.update(render()));
  assert.equal(stack.read().layer, undefined);
  assert.equal(tree.root.findAllByProps({ "aria-label": "这张画布的历史" }).length, 1);

  // Back #2: closes history sheet.
  await act(async () => {
    assert.equal(stack.read().back(), true);
  });
  await act(async () => tree.update(render()));
  assert.equal(tree.root.findAllByProps({ "aria-label": "这张画布的历史" }).length, 0);

  // Reopen history sheet and tap an item -> puts it on canvas and closes sheet.
  await act(async () => histBtn.props.onClick());
  await act(async () => {});
  const tiles = tree.root.findAllByProps({ className: "isc-bench-ht" });
  await act(async () => tiles[1].props.onClick({ detail: 1 }));
  assert.equal(fixture.store.currentImage.id, "h2");
  assert.equal(tree.root.findAllByProps({ "aria-label": "这张画布的历史" }).length, 0);

  await act(async () => tree.unmount());
});

test("tablet width (>= 1024) renders side column with references, params summary, and inline history", async () => {
  setupDOM(1280, 800);
  const { fixture, BenchScreen, ChatContext, createStack } = await bundleBench();
  const calls = [];
  const items = [
    { id: "h1", prompt: "猫", mode: "edit", size: "2048x2048", quality: "medium", createdAt: 2000, previewUrl: "u1" },
  ];
  fixture.store = makeStore(calls);
  fixture.chat = makeChat(calls, items);
  fixture.actions = { save: async () => {} };
  const stack = createStack(() => fixture.store);

  let tree;
  await act(async () => {
    tree = create(
      h(
        ChatContext.Provider,
        { value: { width: "expanded", nav: stack.read(), chat: fixture.chat, bridge: { pick: async () => [], bind: () => () => {} } } },
        h(BenchScreen),
      ),
    );
  });
  await act(async () => {});

  // Compact menu button is hidden on expanded width (shell sidebar is visible).
  assert.equal(tree.root.findAllByProps({ "aria-label": "打开列表" }).length, 0);
  // Right column is rendered with inline history tiles.
  assert.equal(tree.root.findAllByProps({ "aria-label": "工作台侧栏" }).length, 1);
  assert.equal(tree.root.findAllByProps({ className: "isc-bench-ht" }).length, 1);

  await act(async () => tree.unmount());
});
