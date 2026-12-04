import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

test("Windows caption routes controls, refreshes restored state, hides in fullscreen, and cleans up", async () => {
  const dir = await mkdtemp(`${tmpdir()}/image-studio-caption-`);
  const originals = new Map(["window", "document", "localStorage"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const listeners = new Map();
  const emit = (type) => { for (const listener of listeners.get(type) ?? []) listener(); };
  const queries = [];
  const calls = [];
  const runtime = {
    WindowMinimise() { calls.push("minimise"); },
    WindowToggleMaximise() { calls.push("toggle"); },
    Quit() { calls.push("quit"); },
    WindowIsMaximised() { return new Promise((resolve) => queries.push(resolve)); },
  };
  const mockWindow = {
    location: { search: "?target=windows" },
    runtime,
    innerWidth: 1440,
    innerHeight: 980,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
  };
  let view;
  let act;
  try {
    Object.defineProperty(globalThis, "window", { configurable: true, value: mockWindow });
    Object.defineProperty(globalThis, "document", { configurable: true, value: { hasFocus: () => true } });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null } });
    await build({
      stdin: {
        contents: `export { WindowsTitleBarGate } from "./src/platform/windows/WindowsTitleBarGate.tsx";
          export { PlatformProvider } from "./src/platform/context.tsx";
          export { useStudioStore } from "./src/state/studioStore.ts";
          export { getWindowsWindowControls } from "./src/platform/windows/windowControls.ts";
          export { createElement } from "react";
          export { default as renderer } from "react-test-renderer";`,
        resolveDir: fileURLToPath(new URL("..", import.meta.url)),
      },
      outfile: `${dir}/caption.mjs`, bundle: true, platform: "node", format: "esm",
      loader: { ".css": "empty", ".svg": "dataurl" },
      define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: "windows", PACKAGE_VERSION: "test" }) },
    });
    const { WindowsTitleBarGate, PlatformProvider, useStudioStore: store, getWindowsWindowControls, createElement, renderer } = await import(pathToFileURL(`${dir}/caption.mjs`));
    act = renderer.act;

    assert.equal(getWindowsWindowControls(), runtime);
    mockWindow.runtime = {};
    assert.equal(getWindowsWindowControls(), null, "browser previews never get nonfunctional window controls");
    mockWindow.runtime = runtime;

    act(() => { view = renderer.create(createElement(PlatformProvider, null, createElement(WindowsTitleBarGate))); });
    queries.shift()(false);
    await Promise.resolve();
    const button = (label) => view.root.findByProps({ "aria-label": label });
    assert.equal(view.root.findAllByType("button").length, 3);

    act(() => button("最小化").props.onClick());
    act(() => button("最大化").props.onClick());
    assert.deepEqual(calls, ["minimise", "toggle"]);
    assert.equal(button("最大化").props.onDoubleClick, undefined, "buttons never inherit the drag area's double click handler");
    act(() => view.root.findByProps({ className: "windows-titlebar-drag" }).props.onDoubleClick());
    assert.deepEqual(calls, ["minimise", "toggle", "toggle"]);

    act(() => emit("resize"));
    const stale = queries.shift();
    act(() => emit("resize"));
    queries.shift()(true);
    await Promise.resolve();
    assert.ok(button("还原窗口"));
    stale(false);
    await Promise.resolve();
    assert.ok(button("还原窗口"), "an older async query must not overwrite the actual window state");
    act(() => button("还原窗口").props.onClick());
    act(() => emit("resize"));
    queries.shift()(false);
    await Promise.resolve();
    assert.ok(button("最大化"));

    act(() => emit("blur"));
    assert.equal(view.root.findByProps({ className: "windows-titlebar" }).props["data-active"], false);
    act(() => emit("focus"));
    queries.shift()(false);
    await Promise.resolve();
    assert.equal(view.root.findByProps({ className: "windows-titlebar" }).props["data-active"], true);
    act(() => button("关闭窗口").props.onClick());
    assert.deepEqual(calls, ["minimise", "toggle", "toggle", "toggle", "quit"]);

    act(() => store.setState({ fullscreen: true }));
    assert.equal(view.toJSON(), null);
    assert.equal(listeners.get("focus").size, 0);
    assert.equal(listeners.get("blur").size, 0);
    act(() => store.setState({ fullscreen: false }));
    assert.equal(view.root.findAllByType("button").length, 3);

    mockWindow.runtime = {};
    act(() => view.update(createElement(PlatformProvider, null, createElement(WindowsTitleBarGate))));
    assert.equal(view.root.findAllByType("button").length, 0, "a browser keeps the bar but gets no caption buttons");
    act(() => view.root.findByProps({ className: "windows-titlebar-drag" }).props.onDoubleClick());
    assert.equal(calls.length, 5, "double clicking the bar without window controls does nothing");

    mockWindow.runtime = runtime;
    act(() => view.update(createElement(PlatformProvider, null, createElement(WindowsTitleBarGate, {
      leading: createElement("button", { type: "button", "aria-label": "标签" }),
      trailing: createElement("button", { type: "button", "aria-label": "设置" }),
    }))));
    queries.shift()(false);
    await Promise.resolve();
    assert.equal(view.root.findAllByType("button").length, 5, "leading and trailing content sit next to the caption buttons");
    act(() => view.root.findByProps({ className: "windows-titlebar-drag" }).props.onDoubleClick({ target: { closest: () => ({}) } }));
    assert.equal(calls.length, 5, "double clicking a tab inside the drag area never resizes the window");

    act(() => view.unmount());
    view = null;
    queries.shift()(true);
    await Promise.resolve();
    for (const set of listeners.values()) assert.equal(set.size, 0);
  } finally {
    if (view) act(() => view.unmount());
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    await rm(dir, { recursive: true, force: true });
  }
});
