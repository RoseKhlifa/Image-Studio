import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { build } from "esbuild";
import React from "react";
import { act, create } from "react-test-renderer";

const require = createRequire(import.meta.url);
const h = React.createElement;
const mocks = {
  studioStore: "export const useStudioStore = Object.assign(fn => fn(store), { getState: () => store })",
  context: "export const usePlatform = () => ({isAndroidPhone:true})",
  filters: "export const useSummary = () => ({total:12,complete:true})",
  contracts: "export const useChat = () => ({ chat:{} })",
  AppearanceSettings: 'export const AppearanceSettings = "appearance"',
  AboutImageStudioModal: 'export const AboutImageStudioModal = "about"',
  ReleaseHistoryModal: 'export const ReleaseHistoryModal = "releases"',
  androidAgent: "export const agentVerified = () => false",
  profiles: "export function pickAIProfile(){} export function aiTextModelOf(){}",
  ImageServiceSetup: "export const openImageServiceSetup = () => store.open('image')",
  AgentSetup: "export const openAgentSetup = () => store.open('agent')",
  compatState: "export function scheduleCompatibilityExport(){}",
  host: "export const canCheckForAppUpdates = () => true, canReadAppReleaseHistory = () => true, OpenExternalURL = () => {}",
  bridge: "export function openExternalURLForPlatform(){}",
  completionSound: "export function importCompletionSoundFile(){}",
  configBackup: "export const formatConfigBackupTime = () => ''",
};

const result = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from "./src/platform/android/ui/settings/ChatSettings";
    export * from "./src/platform/android/ui/nav/stack";
    export * from "./src/components/common/Modal";
    export * from "./src/state/uiConfirm";
  ` },
  bundle: true, write: false, format: "cjs", platform: "node", packages: "external", jsx: "automatic",
  loader: { ".css": "empty", ".png": "empty", ".jpg": "empty" }, define: { "import.meta.env": "{}" },
  plugins: [{ name: "settings", setup(builder) {
    builder.onResolve({filter: new RegExp("/(" + Object.keys(mocks).join("|") + ")$")}, args =>
      ({path: args.path.split("/").pop(), namespace:"mock"}));
    builder.onLoad({filter: /.*/, namespace:"mock"}, ({path}) => ({contents: mocks[path]}));
  }}],
});

function render() {
  const calls = [];
  const store = {
    profiles:[{id:"a", name:"主号"}], activeProfileId:"a", completionSound:{enabled:true},
    configBackup:{available:true}, autoRetryEnabled:true, autoRetryCount:2, protectStreamPreview:false,
    savePromptSuppressed:false, autoCheckAppUpdates:true, autoBackupConfig:false, cleanupPreviewCacheOnExit:true,
    pushToast() {},
  };
  for (const key of ["open", "setField", "setSavePromptSuppressed", "setCompletionSoundEnabled",
    "setCleanupPreviewCacheOnExit", "setAutoCheckAppUpdates", "setAutoBackupConfig", "setAPIKey", "clearHistory"]) {
    store[key] = async (...args) => { calls.push([key, ...args]); };
  }
  const module = { exports:{} };
  new Function("module", "exports", "require", "store", "document", result.outputFiles[0].text)(
    module, module.exports, id => id === "lucide-react" ? new Proxy({}, { get: () => "icon" }) : id === "react-dom" ? {createPortal: node => node} : require(id), store, {});
  const { ChatSettings, createStack, ModalRegistration, registerUIConfirm } = module.exports;
  const nav = createStack().read();
  const registry = { portal:{}, register:(id, parent, node, dismiss) => nav.register(id, dismiss) };
  function Page() {
    const [open, set] = React.useState(true);
    return open && h(ChatSettings, {onClose: () => set(false)});
  }
  let tree;
  act(() => { tree = create(h(ModalRegistration.Provider, {value:registry}, h(Page)), {createNodeMock: () => ({})}); });
  const button = name => tree.root.findAllByType("button").find(b =>
    b.props["aria-label"] === name || b.findAllByType("span").some(span => span.children[0] === name));
  const click = name => act(() => { button(name).props.onClick(); });
  return {tree, calls, nav, registerUIConfirm, click, button};
}

test("grouped settings open both services and expose advanced controls on demand", () => {
  const { tree, click, calls } = render();
  assert.deepEqual(tree.root.findAllByType("h3").map(n => n.children[0]), ["服务","出图","提醒","外观","数据","应用","危险操作"]);
  assert.equal(tree.root.findAllByProps({"aria-pressed":false}).length, 0);
  click("高级");
  assert.equal(tree.root.findAllByProps({"aria-pressed":false}).length, 5);
  click("画图服务");
  click("助手服务");
  assert.deepEqual(calls, [["open","image"],["open","agent"]]);
});

test("switches and retry count dispatch store actions, including inverted suppression", () => {
  const {click, calls} = render();
  for (const label of ["生成后保存提示","失败自动重试","增加重试次数","流式预览保护","任务提示音","退出时清理预览缓存","自动检查更新","配置备份","自动备份"]) click(label);
  assert.deepEqual(calls, [
    ["setSavePromptSuppressed",true], ["setField","autoRetryEnabled",false], ["setField","autoRetryCount",3],
    ["setField","protectStreamPreview",true], ["setCompletionSoundEnabled",false],
    ["setCleanupPreviewCacheOnExit",false], ["setAutoCheckAppUpdates",false], ["setAutoBackupConfig",true],
  ]);
});

test("appearance opens the existing page and back pops a data sheet before settings", () => {
  const {click, tree, nav} = render();
  click("外观");
  act(() => tree.root.findByType("appearance").props.onClose());
  click("本地历史");
  assert.equal(tree.root.findAllByProps({role:"dialog"}).length,2);
  act(() => { assert.equal(nav.back(),true); });
  assert.equal(tree.root.findAllByProps({role:"dialog"}).length,1);
  act(() => { assert.equal(nav.back(),true); });
  assert.equal(tree.toJSON(),null);
});

test("both dangerous actions require affirmative confirmation", async () => {
  const {click, calls, registerUIConfirm} = render();
  const prompts = [];
  for (const ok of [false,true]) {
    const unregister = registerUIConfirm(async request => { prompts.push(request); return ok; });
    click("清除 API Key");
    click("清空历史");
    await new Promise(resolve => setImmediate(resolve));
    unregister();
    assert.deepEqual(calls, ok ? [["setAPIKey",""],["clearHistory"]] : []);
  }
  assert.equal(prompts.length,4);
  assert.ok(prompts.every(p => p.danger));
});
