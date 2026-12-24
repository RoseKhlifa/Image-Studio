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
      export * from "./src/app/hooks/useStudioBootstrap";
      export * from "./src/app/hooks/useGlobalShortcuts";
    ` },
    write: false, bundle: true, format: "cjs", platform: "node", packages: "external",
    loader: { ".css": "empty", ".png": "dataurl", ".svg": "dataurl" }, jsx: "automatic",
    define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: target, VITE_ANDROID_CHAT: flag }) },
    plugins: [{ name: "shell-fixture", setup(builder) {
      builder.onResolve({ filter: /\/(studioStore|context|Conversation|Viewer|CanvasScreen|SessionList|Gallery|chatBridge|stack|LayerHost|sessions|Composer|ReferenceTray|ParameterChips|ParameterSheet|useThemeColor)$/ }, args => ({ path: args.path.split("/").pop(), namespace: "mock" }));
      builder.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({ contents: {
        studioStore: "export const useStudioStore = selector => selector(fixture.store)",
        context: "export const usePlatform = () => fixture.platform()",
        Conversation: 'export const Conversation = "conversation"',
        Viewer: 'export const Viewer = "viewer", Actions = "actions", useResultActions = () => ({})',
        CanvasScreen: 'export const CanvasScreen = "canvas"',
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
      }[path] }));
    }}],
  });
  const module = { exports: {} };
  const fixture = {};
  new Function("module", "exports", "require", "fixture", result.outputFiles[0].text)(module, module.exports, id => id === "lucide-react" ? new Proxy({}, { get: () => "icon" }) : require(id), fixture);
  fixture.platform = module.exports.readRuntimePlatformState;
  return { ...module.exports, fixture };
}

test("chat requires both the Android runtime and explicit opt-in", async () => {
  for (const target of ["android", "android-pad", "macos", "ios", "windows", "linux", "web"]) {
    const app = await bundle(target, "1");
    assert.equal(app.chatEnabled(app.isAndroid), target.startsWith("android"), target);
  }
  for (const flag of [undefined, "0", "true"]) {
    const app = await bundle("android", flag);
    assert.equal(app.chatEnabled(app.isAndroid), false);
  }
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
