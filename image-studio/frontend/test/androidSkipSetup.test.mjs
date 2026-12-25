import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { build } from "esbuild";
import React from "react";
import { act, create } from "react-test-renderer";

const require = createRequire(import.meta.url);
const h = React.createElement;

function installEnv() {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); },
    removeItem: (k) => { storage.delete(k); },
    clear: () => { storage.clear(); },
  };
  globalThis.document = {
    documentElement: {
      dataset: {},
      classList: { contains: () => false },
      style: { setProperty() {}, removeProperty() {} },
    },
    querySelector: () => null,
  };
  globalThis.window = {
    location: { search: "" },
    innerWidth: 390,
    innerHeight: 844,
    addEventListener() {},
    removeEventListener() {},
    setInterval: () => 1,
    clearInterval() {},
    setTimeout: () => 1,
    clearTimeout() {},
  };
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  return storage;
}

async function bundleSkipSetup() {
  const result = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        export { AndroidChatShell } from "./src/platform/android/ui/AndroidChatShell";
        export { ChatHeader } from "./src/platform/android/ui/ChatHeader";
        export { Composer } from "./src/platform/android/ui/composer/Composer";
        export { BenchScreen } from "./src/platform/android/ui/bench/BenchScreen";
        export { SessionList } from "./src/platform/android/ui/library/SessionList";
        export { SetupBanner } from "./src/platform/android/ui/setup/SetupBanner";
        export { SETUP_SKIPPED_KEY } from "./src/platform/android/ui/setup/setupState";
        export { ChatContext } from "./src/platform/android/ui/contracts";
      `,
    },
    write: false,
    bundle: true,
    format: "cjs",
    platform: "node",
    packages: "external",
    loader: { ".css": "empty", ".png": "dataurl", ".svg": "dataurl", ".jpg": "dataurl" },
    jsx: "automatic",
    define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: "android", VITE_ANDROID_CHAT: "1" }) },
    plugins: [
      {
        name: "skip-setup-fixture",
        setup(builder) {
          builder.onResolve(
            {
              filter:
                /\/(studioStore|studioStore\.images|context|AndroidCanvasStage|Conversation|Viewer|CanvasScreen|Gallery|chatBridge|stack|LayerHost|sessions|ReferenceTray|ParameterChips|ParameterSheet|useThemeColor|useParameters|ImageServiceSetup|AgentSetup|androidAgent|Modal|AndroidPromptTemplateModal|PromptTemplateManagerModal|AppearanceSettings|ChatSettings|images|filters)$/,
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
                    setState: (patch) => Object.assign(fixture.store, typeof patch === "function" ? patch(fixture.store) : patch),
                  },
                );
              `,
              studioStoreImages: `export const createImageActions = () => ({ selectSourceImage: async () => {}, importImageFile: async () => {} });`,
              context: `export const usePlatform = () => ({ androidWidthClass: "compact" });`,
              AndroidCanvasStage: `export const AndroidCanvasStage = () => React.createElement("android-canvas-stage");`,
              Conversation: `export const Conversation = () => React.createElement("conversation");`,
              Viewer: `
                export const Viewer = () => React.createElement("viewer");
                export const Actions = () => React.createElement("actions");
                export const useResultActions = () => ({ open() {}, edit: async () => {}, save: async () => {} });
              `,
              CanvasScreen: `export const CanvasScreen = () => React.createElement("canvas-screen");`,
              Gallery: `export const Gallery = () => React.createElement("gallery");`,
              sessions: `export const useSessions = () => fixture.chat;`,
              stack: `export const useNav = () => fixture.nav;`,
              chatBridge: `export const chatBridge = { pick: async () => [], bind: () => () => {} };`,
              LayerHost: `export const LayerHost = (p) => p.children;`,
              ReferenceTray: `export const ReferenceTray = () => null;`,
              ParameterChips: `export const ParameterChips = () => React.createElement("chips");`,
              ParameterSheet: `export const ParameterSheet = () => null;`,
              useThemeColor: `export const useApplyThemeColor = () => {};`,
              useParameters: `export const useParameters = () => ({ sizeLabel: "1:1 · 2K", quality: "medium", countLabel: "1 张" });`,
              ImageServiceSetup: `
                export const ImageServiceSetup = () => null;
                export const openImageServiceSetup = (id) => fixture.calls.push(["image-setup", id ?? ""]);
              `,
              AgentSetup: `
                export const AgentSetup = () => null;
                export const openAgentSetup = () => fixture.calls.push(["agent-setup"]);
              `,
              androidAgent: `
                export const useAgent = Object.assign((fn) => fn({}), { setState() {} });
                export const cancelAgent = () => {};
                export const drawIntent = () => {};
                export const agentVerified = (s) => !!s.agentVerified;
                export const understand = (text) => fixture.calls.push(["understand", text]);
              `,
              Modal: `export const Modal = (p) => p.children;`,
              AndroidPromptTemplateModal: `export const AndroidPromptTemplateModal = () => null;`,
              PromptTemplateManagerModal: `export const PromptTemplateManagerModal = () => null;`,
              AppearanceSettings: `export const AppearanceSettings = () => null;`,
              ChatSettings: `export const ChatSettings = () => null;`,
              images: `
                export const useBlobURL = () => null;
                export const historyPreviewSrc = () => "";
                export const historyFullSrc = () => "";
                export const sortHistoryItemsByCreatedAtAsc = (items) => [...(items || [])];
              `,
              filters: `
                export const dayLabel = () => "今天";
                export const Thumbnail = () => null;
                export const usePress = (tap) => ({ onClick: tap });
                export const useSummary = () => ({ items: [], total: 0, complete: true });
              `,
            }[path],
          }));
        },
      },
    ],
  });
  const mod = { exports: {} };
  const fixture = { calls: [] };
  new Function("module", "exports", "require", "fixture", "React", result.outputFiles[0].text)(
    mod,
    mod.exports,
    (id) => (id === "lucide-react" ? new Proxy({}, { get: () => "icon" }) : require(id)),
    fixture,
    React,
  );
  return { ...mod.exports, fixture };
}

function textOf(node) {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node) return "";
  if (Array.isArray(node.children)) return node.children.map(textOf).join("");
  return "";
}

function makeBaseFixture(overrides = {}) {
  const calls = [];
  const store = {
    profiles: [],
    activeProfileId: "",
    aiProfileId: "",
    apiKey: "",
    imageModelID: "",
    provider: "openai",
    prompt: "",
    sources: [],
    currentImage: null,
    maskDataURL: null,
    strokes: [],
    annotations: [],
    undoStack: [],
    redoStack: [],
    fullscreen: false,
    settingsOpen: false,
    isRunning: false,
    isOptimizingPrompt: false,
    isInferringPrompt: false,
    errorMessage: null,
    activeWorkspaceId: "ws-1",
    tool: "pan",
    brushSize: 42,
    brushMode: "paint",
    annotationKind: "rect",
    annotationColor: "#ff4d4f",
    maskVisible: true,
    maskOpacity: 0.45,
    compareB: null,
    viewZoom: 1,
    runningJobs: [],
    jobsTotal: 0,
    jobsCompleted: 0,
    lastLogLine: "",
    recentDurations: [],
    progress: null,
    streamPreviews: {},
    batchResults: [],
    resultGridOpen: false,
    batchProcess: { enabled: false },
    agentVerified: false,
    setField(key, value) {
      store[key] = value;
      calls.push(["setField", key, value]);
    },
    pushToast: (msg, kind) => calls.push(["toast", msg, kind]),
    optimizePrompt: () => calls.push(["optimize"]),
    restoreConfigBackup: async () => calls.push(["restore"]),
    ...overrides.store,
  };
  const chat = {
    ready: true,
    busy: false,
    current: "s-1",
    sessions: [{ id: "s-1", title: "新对话", mode: "agent", createdAt: 1000, updatedAt: 1000 }],
    turns: [],
    mode: "agent",
    setMode(mode) {
      chat.mode = mode;
      calls.push(["setMode", mode]);
    },
    currentMode: () => chat.sessions.find((s) => s.id === chat.current)?.mode ?? "agent",
    running: new Set(),
    revision: 1,
    init: async () => {},
    activate: async () => {
      calls.push(["activate", chat.mode]);
      return true;
    },
    rename() {},
    pin() {},
    send: async () => calls.push(["chat.send"]),
    retry: async () => calls.push(["chat.retry"]),
    rerun: async () => calls.push(["chat.rerun"]),
    attach: async () => true,
    append() {},
    cancel: async () => {},
    query: async () => ({ items: [], total: 0, complete: true }),
    ...overrides.chat,
  };
  const nav = {
    screen: { kind: "chat" },
    layer: undefined,
    show: (layer) => calls.push(["show", layer]),
    push: (screen) => calls.push(["push", screen]),
    close: () => calls.push(["close"]),
    home: () => calls.push(["home"]),
    back: () => false,
    register: () => () => {},
    ...overrides.nav,
  };
  return { calls, store, chat, nav };
}

const app = await bundleSkipSetup();

test("fresh install shows guide; skip stores flag, shows app with banner, guards send, and clears once configured", async () => {
  const storage = installEnv();
  const base = makeBaseFixture();
  Object.assign(app.fixture, base);

  let tree;
  await act(async () => {
    tree = create(h(app.AndroidChatShell, { ready: true }, null));
  });

  // Fresh install sees full-screen guide with the new quieter skip action, no header/composer.
  assert.equal(tree.root.findAllByProps({ className: "isc-setup" }).length, 1);
  assert.equal(tree.root.findAllByProps({ className: "isc-header" }).length, 0);
  assert.equal(tree.root.findAllByProps({ className: "isc-composer" }).length, 0);
  const skipBtn = tree.root.findAllByType("button").find((b) => textOf(b) === "先逛逛，稍后再连");
  assert.ok(skipBtn, "skip button should be present on guide");

  // Skipping stores gptcodex.android.setupSkipped = "1" and enters the normal app.
  await act(async () => skipBtn.props.onClick());
  assert.equal(storage.get(app.SETUP_SKIPPED_KEY), "1");
  assert.equal(tree.root.findAllByProps({ className: "isc-setup" }).length, 0);
  assert.equal(tree.root.findAllByProps({ className: "isc-header" }).length, 1);
  assert.equal(tree.root.findAllByType("conversation").length, 1);
  assert.equal(tree.root.findAllByProps({ className: "isc-composer" }).length, 1);

  // Header status reads 「还没连上画图服务 · 去连接」 and opens setup instead of profile sheet.
  const statusBtn = tree.root.findByProps({ className: "isc-status" });
  assert.equal(textOf(statusBtn), "还没连上画图服务 · 去连接");
  await act(async () => statusBtn.props.onClick());
  assert.deepEqual(base.calls.shift(), ["image-setup", ""]);

  // Slim banner appears above composer and its 「去连接」 button opens setup.
  const banner = tree.root.findByProps({ className: "isc-setup-banner" });
  assert.ok(textOf(banner).includes("还没连上画图服务，连上后就能画了"));
  const bannerBtn = tree.root.findByProps({ className: "isc-setup-banner-btn" });
  assert.equal(textOf(bannerBtn), "去连接");
  await act(async () => bannerBtn.props.onClick());
  assert.deepEqual(base.calls.shift(), ["image-setup", ""]);

  // Pressing send while unconfigured opens setup directly without submitting and keeps the prompt.
  base.store.prompt = "一只戴帽子的橘猫";
  await act(async () => tree.update(h(app.AndroidChatShell, { ready: true }, null)));
  const sendBtn = tree.root.findByProps({ "aria-label": "发送" });
  assert.equal(sendBtn.props.disabled, false);
  await act(async () => sendBtn.props.onClick());
  assert.deepEqual(base.calls.shift(), ["image-setup", ""]);
  assert.equal(base.calls.length, 0);
  assert.equal(base.store.prompt, "一只戴帽子的橘猫");

  // Once a service is configured, the banner disappears without auto-sending, and send now submits.
  base.store.profiles = [{ id: "p1", name: "主号", baseURL: "https://api.example.test", imageModelID: "gpt-image-2.6" }];
  base.store.activeProfileId = "p1";
  base.store.apiKey = "sk-live";
  base.store.imageModelID = "gpt-image-2.6";
  await act(async () => tree.update(h(app.AndroidChatShell, { ready: true }, null)));
  assert.equal(tree.root.findAllByProps({ className: "isc-setup-banner" }).length, 0);
  assert.equal(base.calls.length, 0, "configuring must not auto-send");
  assert.equal(base.store.prompt, "一只戴帽子的橘猫");

  // Header status now opens profile sheet and shows assistant status when agent isn't verified yet.
  const configuredStatus = tree.root.findByProps({ className: "isc-status" });
  assert.equal(textOf(configuredStatus), "助手 · 还没连上助手服务");
  await act(async () => configuredStatus.props.onClick());
  assert.deepEqual(base.calls.shift(), ["show", { kind: "profiles" }]);

  // Pressing send again submits via understand().
  await act(async () => tree.root.findByProps({ "aria-label": "发送" }).props.onClick());
  assert.deepEqual(base.calls.shift(), ["understand", "一只戴帽子的橘猫"]);

  await act(async () => tree.unmount());
});

test("user who configured once and deletes every profile goes to banner state, not back to guide", async () => {
  installEnv();
  const base = makeBaseFixture({
    store: {
      profiles: [{ id: "p1", name: "主号", baseURL: "https://api.example.test" }],
      activeProfileId: "p1",
      apiKey: "sk-live",
    },
  });
  Object.assign(app.fixture, base);

  let tree;
  await act(async () => {
    tree = create(h(app.AndroidChatShell, { ready: true }, null));
  });
  assert.equal(tree.root.findAllByProps({ className: "isc-setup" }).length, 0);
  assert.equal(tree.root.findAllByProps({ className: "isc-setup-banner" }).length, 0);

  // Delete every profile -> banner appears, full-screen guide does NOT return.
  base.store.profiles = [];
  base.store.activeProfileId = "";
  base.store.apiKey = "";
  await act(async () => tree.update(h(app.AndroidChatShell, { ready: true }, null)));
  assert.equal(tree.root.findAllByProps({ className: "isc-setup" }).length, 0);
  assert.equal(tree.root.findAllByProps({ className: "isc-setup-banner" }).length, 1);
  await act(async () => tree.unmount());

  // Even after a restart (fresh mount), still lands in the banner state rather than the guide.
  await act(async () => {
    tree = create(h(app.AndroidChatShell, { ready: true }, null));
  });
  assert.equal(tree.root.findAllByProps({ className: "isc-setup" }).length, 0);
  assert.equal(tree.root.findAllByProps({ className: "isc-setup-banner" }).length, 1);
  await act(async () => tree.unmount());
});

test("workbench shows unconfigured status and banner, guards 生成, and clears once configured", async () => {
  const storage = installEnv();
  storage.set(app.SETUP_SKIPPED_KEY, "1");
  const base = makeBaseFixture({
    store: { prompt: "给小猫加顶贝雷帽" },
    chat: {
      current: "s-bench",
      mode: "bench",
      sessions: [{ id: "s-bench", title: "新画布", mode: "bench", createdAt: 1000, updatedAt: 1000 }],
    },
  });
  Object.assign(app.fixture, base);

  let tree;
  await act(async () => {
    tree = create(h(app.AndroidChatShell, { ready: true }, null));
  });

  // Topbar status reads unconfigured copy and opens setup.
  const statusBtn = tree.root.findByProps({ className: "isc-status" });
  assert.equal(textOf(statusBtn), "还没连上画图服务 · 去连接");
  await act(async () => statusBtn.props.onClick());
  assert.deepEqual(base.calls.shift(), ["image-setup", ""]);

  // Banner appears above bench dock and opens setup.
  const banner = tree.root.findByProps({ className: "isc-setup-banner" });
  assert.equal(banner.props["data-variant"], "bench");
  await act(async () => tree.root.findByProps({ className: "isc-setup-banner-btn" }).props.onClick());
  assert.deepEqual(base.calls.shift(), ["image-setup", ""]);

  // Pressing 生成 while unconfigured opens setup, does not send, and preserves prompt.
  const goBtn = tree.root.findByProps({ className: "isc-bench-go" });
  await act(async () => goBtn.props.onClick());
  assert.deepEqual(base.calls.shift(), ["image-setup", ""]);
  assert.equal(base.calls.length, 0);
  assert.equal(base.store.prompt, "给小猫加顶贝雷帽");

  // Once configured, banner disappears and 生成 sends normally.
  base.store.profiles = [{ id: "p1", name: "主号", baseURL: "https://api.example.test", imageModelID: "gpt-image-2.6" }];
  base.store.activeProfileId = "p1";
  base.store.apiKey = "sk-live";
  base.store.imageModelID = "gpt-image-2.6";
  await act(async () => tree.update(h(app.AndroidChatShell, { ready: true }, null)));
  assert.equal(tree.root.findAllByProps({ className: "isc-setup-banner" }).length, 0);
  await act(async () => tree.root.findByProps({ className: "isc-bench-go" }).props.onClick());
  assert.deepEqual(base.calls.shift(), ["chat.send"]);

  await act(async () => tree.unmount());
});

test("mode switch lets unconfigured users browse both modes and preserves AgentSetup gate once configured", async () => {
  installEnv();
  const base = makeBaseFixture({
    chat: {
      current: "s-bench",
      mode: "bench",
      sessions: [{ id: "s-bench", title: "新画布", mode: "bench", createdAt: 1000, updatedAt: 1000 }],
    },
  });
  Object.assign(app.fixture, base);

  let tree;
  const render = () =>
    h(
      app.ChatContext.Provider,
      { value: { width: "compact", nav: base.nav, chat: base.chat, bridge: {} } },
      h(app.SessionList, { variant: "drawer" }),
    );
  await act(async () => {
    tree = create(render());
  });

  // Unconfigured: switching to 助手 works without opening AgentSetup.
  const agentBtn = tree.root.findByProps({ "aria-label": "助手" });
  await act(async () => agentBtn.props.onClick());
  assert.deepEqual(base.calls, [["setMode", "agent"], ["activate", "agent"], ["home"]]);

  // Once an image service exists without a verified assistant service, switching to 助手 opens AgentSetup.
  base.calls.length = 0;
  base.store.profiles = [{ id: "p1", name: "主号", baseURL: "https://api.example.test" }];
  base.store.activeProfileId = "p1";
  base.store.apiKey = "sk-live";
  base.store.agentVerified = false;
  await act(async () => tree.update(render()));
  await act(async () => tree.root.findByProps({ "aria-label": "助手" }).props.onClick());
  assert.deepEqual(base.calls, [["agent-setup"]]);

  await act(async () => tree.unmount());
});
