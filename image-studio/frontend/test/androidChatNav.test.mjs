import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { bindViewport } from "../src/platform/android/ui/nav/viewport.ts";
import { captureEscape } from "../src/platform/android/ui/nav/back.ts";

const result = await build({
  entryPoints: ["src/platform/android/ui/nav/stack.ts"],
  bundle: true, platform: "node", packages: "external", write: false,
  plugins: [{ name: "store", setup(builder) {
    builder.onResolve({ filter: /\/studioStore$/ }, () => ({ path: "store", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "export const useStudioStore = {}" }));
  } }],
});
const module = { exports: {} };
new Function("module", "require", result.outputFiles[0].text)(module, createRequire(import.meta.url));
const { createStack } = module.exports;

test("nested menus close singly, push clears menus, viewer returns to same gallery", () => {
  const { read } = createStack(() => ({ fullscreen: false }));
  const { push, show, back, home } = read();
  const gallery = { kind: "gallery", scope: "archive" };
  show({ kind: "drawer" });
  push(gallery);
  assert.equal(read().layer, undefined);
  show({ kind: "actions" });
  show({ kind: "reference", index: 0 });
  assert.equal(back(), true);
  assert.equal(read().layer.kind, "actions");
  push({ kind: "viewer" });
  assert.equal(back(), true);
  assert.equal(read().screen, gallery);
  assert.equal(back(), true);
  assert.equal(back(), false);
  push(gallery);
  show({ kind: "drawer" });
  home();
  assert.equal(back(), false);
});

test("a vetoed parent remains after child dismissal and stale unregister", () => {
  const { read } = createStack(() => ({ fullscreen: false }));
  const { register, back, show } = read();
  show({ kind: "drawer" });
  const calls = [];
  const stale = register("parent", () => assert.fail());
  const remove = register("parent", () => calls.push("veto"));
  stale();
  const child = register("child", () => { calls.push("child"); child(); });
  assert.equal(back(), true);
  child();
  assert.equal(back(), true);
  assert.equal(back(), true);
  assert.deepEqual(calls, ["child", "veto", "veto"]);
  assert.equal(read().layer.kind, "drawer");
  remove();
  remove();
  assert.equal(back(), true);
  assert.equal(back(), false);
});

test("rapid back waits for fullscreen exit between overlay and screen", async () => {
  const pending = Promise.withResolvers();
  let count = 0;
  const state = { fullscreen: true, setFullscreen(value) {
    count++;
    state.fullscreen = value;
    return pending.promise;
  }};
  const { read } = createStack(() => state);
  const { show, push, back } = read();
  push({ kind: "canvas" });
  show({ kind: "params" });
  assert.equal(back(), true);
  assert.equal(count, 0);
  assert.equal(back(), true);
  assert.equal(back(), true);
  assert.equal(read().screen.kind, "canvas");
  assert.equal(count, 1);
  pending.resolve();
  await pending.promise;
  assert.equal(back(), true);
  assert.equal(back(), false);
});

test("Escape respects composition and blocks propagation only on consumption", () => {
  globalThis.window = new EventTarget();
  let count = 0;
  const dispose = captureEscape(() => ++count === 1);
  const fire = isComposing => window.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape", isComposing }));
  assert.equal(fire(true), true);
  assert.equal(fire(false), false);
  assert.equal(fire(false), true);
  dispose();
  fire(false);
  assert.equal(count, 2);
});

test("visual viewport and native IME use one height and no duplicate bottom inset", () => {
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0 });
  globalThis.window = Object.assign(new EventTarget(), { visualViewport: viewport, innerHeight: 900 });
  const values = new Map();
  globalThis.document = { documentElement: { style: {
    getPropertyValue: key => values.get(key) ?? "",
    setProperty: (key, value) => value ? values.set(key, value) : values.delete(key),
  }}};
  const dispose = bindViewport();
  const bars = { top: 32, left: 5, right: 6, bottom: 24, imeVisible: false };
  window.__imageStudioChatInsets(bars);
  assert.match(values.get("--isc-inset-bottom"), /24px/);
  window.__imageStudioChatInsets({ ...bars, imeVisible: true });
  viewport.height = 400;
  viewport.dispatchEvent(new Event("resize"));
  viewport.offsetTop = 42;
  viewport.dispatchEvent(new Event("scroll"));
  assert.equal(values.get("--isc-offset-top"), "42px");
  assert.equal(values.get("--isc-vh"), "400px");
  assert.equal(values.get("--isc-inset-bottom"), "0px");
  dispose();
  viewport.dispatchEvent(new Event("resize"));
  assert.equal(values.size, 0);
  assert.equal(window.__imageStudioChatInsets, undefined);
  window.visualViewport = null;
  const cleanup = bindViewport();
  assert.equal(values.get("--isc-vh"), "900px");
  cleanup();
});

test("opening the viewer twice still closes with one back press", () => {
  const { read } = createStack(() => ({ fullscreen: false }));
  read().push({ kind: "viewer", item: { id: "a" } });
  read().push({ kind: "viewer", item: { id: "b" } });
  assert.equal(read().screen.item.id, "b");
  assert.equal(read().back(), true);
  assert.equal(read().screen.kind, "chat");
  read().push({ kind: "gallery", scope: "all" });
  read().push({ kind: "viewer", item: { id: "c" } });
  read().back();
  assert.equal(read().screen.kind, "gallery");
});

test("a dialog that left the page without unregistering does not swallow back", () => {
  const { read } = createStack(() => ({ fullscreen: false }));
  read().push({ kind: "gallery", scope: "all" });
  let alive = true;
  read().register("settings", () => {}, () => alive);
  alive = false;
  assert.equal(read().back(), true);
  assert.equal(read().screen.kind, "chat");
});

test("a page pushed after a dead dialog still closes with one back press", () => {
  const { read } = createStack(() => ({ fullscreen: false }));
  let alive = true;
  read().register("settings", () => {}, () => alive);
  alive = false;
  read().push({ kind: "gallery", scope: "all" });
  assert.equal(read().back(), true);
  assert.equal(read().screen.kind, "chat");
});
