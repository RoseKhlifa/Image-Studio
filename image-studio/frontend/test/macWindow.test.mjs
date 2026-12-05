import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const frontendDir = fileURLToPath(new URL("..", import.meta.url));

async function loadMacWindow() {
  const dir = await mkdtemp(`${tmpdir()}/image-studio-mac-window-`);
  await build({
    stdin: {
      contents: `export * from "./src/platform/macos/macWindow.ts";`,
      resolveDir: frontendDir,
    },
    outfile: `${dir}/macWindow.mjs`, bundle: true, platform: "node", format: "esm",
    define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: "macos", PACKAGE_VERSION: "test" }) },
  });
  const module = await import(pathToFileURL(`${dir}/macWindow.mjs`));
  await rm(dir, { recursive: true, force: true });
  return module;
}

const macWindow = await loadMacWindow();

test("every native menu command has a frontend action and a handler", async () => {
  const goSource = await readFile(new URL("../../backend/mac_menu.go", import.meta.url), "utf8");
  const goActions = [...goSource.matchAll(/macMenuAction\w+\s*=\s*"([^"]+)"/g)].map((match) => match[1]).sort();
  assert.ok(goActions.length > 10, "found the Go action constants");
  assert.deepEqual([...macWindow.MAC_MENU_ACTIONS].sort(), goActions);

  const hookSource = await readFile(new URL("../src/platform/macos/useMacAppMenu.ts", import.meta.url), "utf8");
  const handled = [...hookSource.matchAll(/case "([^"]+)":/g)].map((match) => match[1]).sort();
  assert.deepEqual(handled, goActions);
});

test("only known menu actions are accepted", () => {
  assert.equal(macWindow.isMacMenuAction("about"), true);
  assert.equal(macWindow.isMacMenuAction("toggle-fullscreen"), true);
  assert.equal(macWindow.isMacMenuAction("rm"), false);
  assert.equal(macWindow.isMacMenuAction(undefined), false);
  assert.equal(macWindow.isMacMenuAction({ action: "about" }), false);
});

test("the title bar lines up with the traffic lights the window reports", () => {
  const { macTitleBarLayout } = macWindow;
  // No native window (browser preview): unified toolbar defaults.
  assert.deepEqual(macTitleBarLayout(null), { height: 52, lightsWidth: 84 });
  assert.deepEqual(macTitleBarLayout({ native: false, lightsRight: 0, lightsCenterY: 0, fullscreen: false }), { height: 52, lightsWidth: 84 });
  // macOS 11 and later with a unified toolbar.
  assert.deepEqual(macTitleBarLayout({ native: true, lightsRight: 72, lightsCenterY: 26, fullscreen: false }), { height: 52, lightsWidth: 84 });
  // A shorter title bar (older releases) and fractional positions.
  assert.deepEqual(macTitleBarLayout({ native: true, lightsRight: 67.5, lightsCenterY: 19, fullscreen: false }), { height: 38, lightsWidth: 80 });
  // Native full screen hides the buttons, so nothing is reserved for them.
  assert.deepEqual(macTitleBarLayout({ native: true, lightsRight: 72, lightsCenterY: 26, fullscreen: true }), { height: 52, lightsWidth: 0 });
  // Values from a window that is not laid out yet fall back to the defaults.
  assert.deepEqual(macTitleBarLayout({ native: true, lightsRight: 0, lightsCenterY: 900, fullscreen: false }), { height: 52, lightsWidth: 84 });
  assert.deepEqual(macTitleBarLayout({ native: true, lightsRight: Number.NaN, lightsCenterY: Number.NaN, fullscreen: false }), { height: 52, lightsWidth: 84 });
});

test("window calls go to the bound service and are harmless without one", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const calls = [];
  try {
    // Browser preview: no service at all.
    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    assert.equal(await macWindow.prepareMacMenu(), false);
    macWindow.setMacViewMenuState(true, false, false);
    macWindow.macTitleBarDoubleClick();

    const Service = {
      PrepareMacMenu: async () => { calls.push(["PrepareMacMenu"]); return true; },
      SetMacViewMenuState: async (...args) => { calls.push(["SetMacViewMenuState", ...args]); },
      SetMacAppearance: async (...args) => { calls.push(["SetMacAppearance", ...args]); },
      MacTitleBarDoubleClick: async () => { calls.push(["MacTitleBarDoubleClick"]); throw new Error("no window"); },
    };
    Object.defineProperty(globalThis, "window", { configurable: true, value: { go: { backend: { Service } } } });
    assert.equal(await macWindow.prepareMacMenu(), true);
    macWindow.setMacViewMenuState(false, true, true);
    macWindow.setMacAppearance("dark");
    // A failing native call must not surface as an unhandled rejection.
    macWindow.macTitleBarDoubleClick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, [
      ["PrepareMacMenu"],
      ["SetMacViewMenuState", false, true, true],
      ["SetMacAppearance", "dark"],
      ["MacTitleBarDoubleClick"],
    ]);
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else delete globalThis.window;
  }
});
