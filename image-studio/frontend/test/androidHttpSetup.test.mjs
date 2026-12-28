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
  contracts: "export const useChat = () => ({})",
  CustomHeaders: "export const HeaderSection = () => null",
  Modal: "export const Modal = ({children}) => children",
  androidAgent: `
    import { create } from "zustand";
    export const useAgent = create(() => ({setup:false}));
    export function markAgentVerified() {}
    export function shareImages() { return false }
  `,
  host: "export const GetStoredAPIKey = async () => 'demo-key', probeCurrentUpstream = store.probe",
  agentTransport: "export const requestAgentJSON = store.request",
};

const result = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from "./src/platform/android/ui/agent/ImageServiceSetup";
    export * from "./src/platform/android/ui/agent/AgentSetup";
    export { needsInsecureOptIn } from "./src/lib/security";
  ` },
  bundle: true, write: false, format: "cjs", platform: "node", packages: "external", jsx: "automatic",
  loader: { ".css": "empty", ".png": "empty", ".jpg": "empty" }, define: { "import.meta.env": "{}" },
  plugins: [{ name: "http-setup", setup(builder) {
    builder.onResolve({filter: new RegExp("/(" + Object.keys(mocks).join("|") + ")$")}, args =>
      ({path: args.path.split("/").pop(), namespace:"mock"}));
    builder.onLoad({filter: /.*/, namespace:"mock"}, ({path}) => ({contents: mocks[path], resolveDir: process.cwd()}));
  }}],
});

const lan = "http://192.168.1.10:3000";
function load(store) {
  const module = { exports: {} };
  new Function("module", "exports", "require", "store", result.outputFiles[0].text)(
    module, module.exports, require, store);
  return module.exports;
}

test("only remote HTTP needs consent", () => {
  const { needsInsecureOptIn } = load({});
  for (const url of ["https://example.org", "http://localhost:3000", "http://test.localhost",
    "http://127.0.0.1", "http://[::1]", "http://[0:0:0:0:0:0:0:1]", "garbage"]) {
    assert.equal(needsInsecureOptIn(url), false, url);
  }
  for (const url of [lan, "http://example.org", "http://localhost.example.org"]) {
    assert.equal(needsInsecureOptIn(url), true, url);
  }
});

function render(sheet, profile = {}, shared = false) {
  const calls = {};
  const api = load({
    profiles: profile.id ? [{ textModelID: "", ...profile }] : [],
    activeProfileId: shared || sheet === "ImageService" ? profile.id : "",
    aiProfileId: shared ? "" : profile.id,
    async probe(...args) { calls.probe = args; return { models: [{ id: "gpt-image-1" }] }; },
    async request(input) { calls.request = input; return { ok: true }; },
    async createProfile(input) { calls.create = input; return "new"; },
    async updateProfile(id, patch) { calls.update = { id, ...patch }; return true; },
    async setAIProfile() { return true; },
    async setActiveProfile() {},
    pushToast() {},
  });
  let tree;
  act(() => {
    api["open" + sheet + "Setup"]();
    tree = create(h(api[sheet + "Setup"]));
  });
  const inputs = () => tree.root.findAllByType("input");
  const checkbox = () => tree.root.findAllByProps({ className: "isc-agent-check" })
    .find(label => label.findByType("span").children[0] === "允许不安全连接（HTTP）")?.findByType("input");
  return {
    calls, checkbox, get tree() { return tree; },
    url: value => act(() => inputs()[0].props.onChange({ target: { value } })),
    key: () => act(() => tree.root.findByProps({ type: "password" }).props.onChange({ target: { value: "demo-key" } })),
    tick: () => act(() => checkbox().props.onChange({ target: { checked: true } })),
    error: () => tree.root.findByProps({ role: "alert" }).children[0],
    focus: () => act(async () => inputs().find(i => i.props.list).props.onFocus()),
    click: text => act(async () => tree.root.findAllByType("button").find(b => b.children.includes(text)).props.onClick()),
  };
}

test("image setup gates listing and saves HTTP consent", async () => {
  const ui = render("ImageService");
  ui.url("https://example.org");
  assert.equal(ui.checkbox(), undefined);
  ui.url(lan);
  ui.key();
  assert.equal(ui.checkbox().props.checked, false);
  await ui.click("读取模型列表");
  assert.match(ui.error(), /「连接安全」里勾选「允许不安全连接」/);
  assert.equal(ui.calls.probe, undefined);
  ui.tick();
  await ui.click("读取模型列表");
  assert.equal(ui.calls.probe[6], true);
  await ui.click("保存并使用");
  assert.equal(ui.calls.create.allowInsecureConnection, true);
});

for (const existing of [false, true]) {
  test("separate assistant HTTP consent on " + (existing ? "update" : "create"), async () => {
    const ui = render("Agent", existing ? { id: "agent", baseURL: lan } : {});
    if (!existing) { ui.url(lan); ui.key(); }
    await ui.click("测试并保存");
    assert.match(ui.error(), /「连接安全」里勾选「允许不安全连接」/);
    assert.equal(ui.calls.request, undefined);
    ui.tick();
    await ui.focus();
    assert.equal(ui.calls.probe[6], true);
    await ui.click("测试并保存");
    assert.equal(ui.calls.request.allowInsecureConnection, true);
    assert.equal(ui.calls[existing ? "update" : "create"].allowInsecureConnection, true);
  });
}

test("shared assistant inherits consent without rewriting it", async () => {
  const ui = render("Agent", { id: "active", baseURL: lan, allowInsecureConnection: true }, true);
  assert.equal(ui.checkbox(), undefined);
  await ui.click("测试并保存");
  assert.equal(ui.calls.request.allowInsecureConnection, true);
  assert.equal("allowInsecureConnection" in ui.calls.update, false);
});

test("image consent stays scoped to the saved address", async () => {
  const ui = render("ImageService", { id: "image", baseURL: lan, allowInsecureConnection: true, imageModelID: "gpt-image-1" });
  assert.equal(ui.checkbox().props.checked, true);
  ui.url("http://other.example.org");
  assert.equal(ui.checkbox().props.checked, false);
  ui.url("https://example.org");
  await ui.click("保存并使用");
  assert.equal(ui.calls.update.allowInsecureConnection, false);
});

test("HTTP opt-in stays folded until a check needs it", async () => {
  const ui = render("ImageService");
  ui.url(lan);
  ui.key();
  const fold = () => ui.checkbox() && ui.tree.root.findAllByType("details").find(d => d.findAllByProps({ className: "isc-agent-check" }).length);
  assert.equal(fold().props.open, false);
  await ui.click("读取模型列表");
  assert.equal(fold().props.open, true);
});
