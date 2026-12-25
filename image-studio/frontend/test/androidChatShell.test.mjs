import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { build } from "esbuild";
import React from "react";
import { act, create } from "react-test-renderer";

const require = createRequire(import.meta.url);
const h = React.createElement;
const listeners = new Set();
let modal = false;
globalThis.document = {
  documentElement: { dataset: {}, classList: { contains: () => false }, style: { setProperty() {}, removeProperty() {} } },
  querySelector: () => modal ? {} : null,
};
globalThis.window = {
  location: { search: "" }, innerWidth: 390, innerHeight: 844,
  addEventListener: (name, fn) => { if (name === "keydown") listeners.add(fn); },
  removeEventListener: (_, fn) => listeners.delete(fn),
};

async function bundle(target, flag) {
  const result = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      export * from "./src/platform/index";
      export * from "./src/platform/android/ui/enabled";
      export * from "./src/platform/android/ui/AndroidChatShell";
      export * from "./src/platform/android/ui/ChatHeader";
      export * from "./src/platform/android/ui/contracts";
      export * from "./src/app/hooks/useStudioBootstrap";
      export * from "./src/app/hooks/useGlobalShortcuts";
    ` },
    write: false, bundle: true, format: "cjs", platform: "node", packages: "external",
    loader: { ".css": "empty", ".png": "dataurl", ".svg": "dataurl" }, jsx: "automatic",
    define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: target, VITE_ANDROID_CHAT: flag }) },
    plugins: [{ name: "shell-fixture", setup(builder) {
      builder.onResolve({ filter: /\/(studioStore|context|Conversation|Viewer|CanvasScreen|BenchScreen|SessionList|Gallery|chatBridge|stack|LayerHost|sessions|Composer|ReferenceTray|ParameterChips|ParameterSheet|useThemeColor|ImageServiceSetup|AgentSetup|pages)$/ }, args => ({ path: args.path.split("/").pop(), namespace: "mock" }));
      builder.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({ contents: {
        studioStore: "export const useStudioStore = selector => selector(fixture.store)",
        context: "export const usePlatform = () => fixture.platform()",
        Conversation: 'export const Conversation = "conversation"',
        Viewer: 'export const Viewer = "viewer", Actions = "actions", useResultActions = () => ({})',
        CanvasScreen: 'export const CanvasScreen = "canvas"',
        BenchScreen: 'export const BenchScreen = "bench"',
        SessionList: "export const SessionList = p => p.variant",
        Gallery: 'export const Gallery = "gallery"',
        sessions: "export const useSessions = () => fixture.chat",
        stack: "export const useNav = () => fixture.nav",
        chatBridge: "export const chatBridge = {}",
        LayerHost: "export const LayerHost = p => p.children",
        Composer: 'export const Composer = "composer"',
        ReferenceTray: 'export const ReferenceTray = "tray"',
        ParameterChips: 'export const ParameterChips = "chips"',
        ParameterSheet: 'export const ParameterSheet = "sheet"',
        useThemeColor: "export const useApplyThemeColor = () => {}",
        ImageServiceSetup: 'export const ImageServiceSetup = () => null; export const openImageServiceSetup = (id) => fixture.openImageService?.(id)',
        AgentSetup: 'export const AgentSetup = () => null; export const openAgentSetup = () => {}',
        pages: 'export const SettingsPages = () => null; export const openSettingsPage = () => {}; export const openAppearancePage = () => {}',
      }[path] }));
    }}],
  });
  const module = { exports: {} };
  const fixture = {};
  new Function("module", "exports", "require", "fixture", result.outputFiles[0].text)(module, module.exports, id => id === "lucide-react" ? new Proxy({}, { get: () => "icon" }) : require(id), fixture);
  fixture.platform = module.exports.readRuntimePlatformState;
  return { ...module.exports, fixture };
}

test("chat is the Android default, never on other platforms, and 0 switches it off", async () => {
  for (const flag of [undefined, "1"]) {
    for (const target of ["android", "android-pad", "macos", "ios", "windows", "linux", "web"]) {
      const app = await bundle(target, flag);
      assert.equal(app.chatEnabled(app.isAndroid), target.startsWith("android"), `${target} ${flag}`);
    }
  }
  const off = await bundle("android", "0");
  assert.equal(off.chatEnabled(off.isAndroid), false);
});

test("gates precede bootstrap and init, resizing preserves composer, shortcuts respect layers", async () => {
  const { fixture, AndroidChatShell, useStudioBootstrap, useGlobalShortcuts } = await bundle("android", "1");
  const calls = [];
  let boot, init;
  fixture.store = {
    bootstrap: () => new Promise(resolve => { boot = resolve; }),
    profiles: [{ id: "a", baseURL: "test" }], activeProfileId: "a", apiKey: "test",
  };
  fixture.chat = {
    ready: true, running: new Set(), sessions: [], current: "",
    init: () => new Promise(resolve => { calls.push("init"); init = resolve; }),
    send: () => calls.push("send"), activate: async () => { calls.push("new"); return true; },
  };
  fixture.nav = { screen: { kind: "chat" }, back: () => calls.push("back"), home: () => calls.push("home") };
  function App() {
    useGlobalShortcuts({ isMac: false, enabled: false });
    return h(AndroidChatShell, { ready: useStudioBootstrap() }, h("gate"));
  }
  let tree;
  await act(async () => { tree = create(h(App)); });
  assert.equal(tree.root.findAllByType("gate").length, 1);
  assert.deepEqual(calls, []);
  await act(async () => boot());
  assert.deepEqual(calls, ["init"]);
  assert.equal(listeners.size, 0);
  await act(async () => init());
  const composer = tree.root.findByType("composer");
  for (const [width, variant] of [[599, ""], [600, "rail"], [839, "rail"], [840, "sidebar"]]) {
    window.innerWidth = width;
    await act(async () => tree.update(h(App)));
    assert.equal(tree.root.findAllByType("aside").flatMap(node => node.props.children.props.variant).join(""), variant);
    assert.equal(tree.root.findByType("composer"), composer);
  }
  assert.equal(listeners.size, 1);
  const key = (key, opts) => listeners.forEach(fn => fn({ key, ctrlKey: true, preventDefault() {}, ...opts }));
  key("Enter", { isComposing: true });
  modal = true;
  key("n");
  modal = false;
  fixture.nav.layer = { kind: "params" };
  await act(async () => tree.update(h(App)));
  key("w");
  fixture.nav.layer = undefined;
  await act(async () => tree.update(h(App)));
  key("Enter");
  key("n", { ctrlKey: false, metaKey: true });
  await Promise.resolve();
  key("w");
  assert.deepEqual(calls, ["init", "send", "new", "home", "back"]);
  await act(async () => tree.unmount());
  assert.equal(listeners.size, 0);
  assert.equal(document.documentElement.dataset.androidUi, undefined);
});

test("header status opens profile bottom sheet instead of native select", async () => {
  const { fixture, ChatHeader, ProfileSheet, ChatContext } = await bundle("android", "1");
  const calls = [];
  fixture.store = {
    profiles: [
      { id: "p1", name: "主号", imageModelID: "gpt-image-2.6", baseURL: "https://a.test" },
      { id: "p2", name: "备用", imageModelID: "gpt-image-1.5", baseURL: "https://b.test" },
    ],
    activeProfileId: "p1",
    apiKey: "sk-test",
    imageModelID: "gpt-image-2.6",
    setActiveProfile: id => calls.push(["profile", id]),
    openUpstreamConfig: source => calls.push(["config", source]),
  };
  fixture.openImageService = () => calls.push(["image-service"]);
  const nav = { screen: { kind: "chat" }, show: layer => calls.push(["show", layer]), close: () => calls.push(["close"]) };
  const chat = { busy: false, sessions: [], current: "" };
  let tree;
  await act(async () => {
    tree = create(h(ChatContext.Provider, { value: { width: "compact", nav, chat, bridge: {} } }, h(ChatHeader)));
  });
  assert.equal(tree.root.findAllByType("select").length, 0);
  const statusBtn = tree.root.findByProps({ "aria-label": "切换画图服务" });
  await act(async () => statusBtn.props.onClick());
  assert.deepEqual(calls.shift(), ["show", { kind: "profiles" }]);
  await act(async () => tree.unmount());

  await act(async () => {
    tree = create(h(ChatContext.Provider, { value: { width: "compact", nav, chat, bridge: {} } }, h(ProfileSheet)));
  });
  const rows = tree.root.findAllByProps({ className: "isc-profile-row" });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].props["aria-pressed"], true);
  assert.equal(rows[1].props["aria-pressed"], false);
  await act(async () => rows[1].props.onClick());
  assert.deepEqual(calls.splice(0, 2), [["close"], ["profile", "p2"]]);
  const manage = tree.root.findByProps({ className: "isc-profile-row isc-profile-manage" });
  await act(async () => manage.props.onClick());
  assert.deepEqual(calls.splice(0, 2), [["close"], ["image-service"]]);
  await act(async () => tree.unmount());
});
