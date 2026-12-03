import assert from "node:assert/strict";
import test from "node:test";
import {
  createSettingsMirror,
  installStorageHooks,
  isMirroredSettingKey,
  planSettingsSync,
  SETTINGS_SYNCED_KEY,
  startSettingsMirror,
} from "../src/lib/settingsMirror.ts";
import { createFakeLibrary, FakeStorage } from "./fakeHostLibrary.mjs";

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

test("only the app's own settings are mirrored, never API keys or per-webview markers", () => {
  assert.equal(isMirroredSettingKey("gptcodex.theme"), true);
  assert.equal(isMirroredSettingKey("gptcodex.advancedFloatingPanel.windows"), true);
  assert.equal(isMirroredSettingKey("android-shell.outputDir"), true);
  assert.equal(isMirroredSettingKey("gptcodex.apiKey"), false);
  assert.equal(isMirroredSettingKey("gptcodex.responses.apiKey"), false);
  assert.equal(isMirroredSettingKey("image-studio.browser-key.profile-1"), false);
  assert.equal(isMirroredSettingKey("gptcodex.compatStateUpdatedAt"), false);
  assert.equal(isMirroredSettingKey(SETTINGS_SYNCED_KEY), false);
  assert.equal(isMirroredSettingKey("other.setting"), false);
});

test("a webview that never synced takes the library's values and adds what only it has", () => {
  const plan = planSettingsSync(
    { "gptcodex.theme": "light", "gptcodex.fontScale": "1.1" },
    { "gptcodex.theme": "dark", "gptcodex.presets": "[]", "gptcodex.apiKey": "sk-should-not-restore" },
    false,
  );
  assert.deepEqual(plan.restore, { "gptcodex.theme": "dark", "gptcodex.presets": "[]" });
  assert.deepEqual(plan.set, { "gptcodex.fontScale": "1.1" });
  assert.deepEqual(plan.remove, []);
});

test("a webview that synced before is the source of truth for the library", () => {
  const plan = planSettingsSync(
    { "gptcodex.theme": "light", "gptcodex.fontScale": "1" },
    { "gptcodex.theme": "dark", "gptcodex.fontScale": "1", "gptcodex.removedLater": "x" },
    true,
  );
  assert.deepEqual(plan.restore, {});
  assert.deepEqual(plan.set, { "gptcodex.theme": "light" });
  assert.deepEqual(plan.remove, ["gptcodex.removedLater"]);
});

test("storage hooks patch the prototype and only report changes to the watched storage", () => {
  const watched = new FakeStorage();
  const other = new FakeStorage();
  const changes = [];
  const uninstall = installStorageHooks(watched, (key) => changes.push(key));
  try {
    watched.setItem("gptcodex.theme", "dark");
    watched.removeItem("gptcodex.theme");
    other.setItem("gptcodex.theme", "light");
    watched.clear();
    assert.deepEqual(changes, ["gptcodex.theme", "gptcodex.theme", null]);
    assert.equal(other.getItem("gptcodex.theme"), "light");
    assert.equal(Object.hasOwn(watched, "setItem"), false);
  } finally {
    uninstall();
  }
  watched.setItem("after", "1");
  assert.equal(changes.length, 3);
});

test("the mirror batches changes, reads the latest values and retries failed writes", async () => {
  const storage = new FakeStorage();
  storage.setItem("gptcodex.theme", "dark");
  const writes = [];
  let fail = true;
  const mirror = createSettingsMirror(storage, async (set, remove) => {
    writes.push({ set, remove });
    if (fail) {
      fail = false;
      throw new Error("busy");
    }
  }, 5);
  storage.setItem("gptcodex.fontScale", "1.2");
  mirror.queue(["gptcodex.fontScale"]);
  storage.setItem("gptcodex.fontScale", "1.3");
  storage.removeItem("gptcodex.theme");
  mirror.queue(["gptcodex.theme"]);
  await mirror.flushNow();
  assert.deepEqual(writes[0], { set: { "gptcodex.fontScale": "1.3" }, remove: ["gptcodex.theme"] });
  await mirror.flushNow();
  assert.deepEqual(writes[1], { set: { "gptcodex.fontScale": "1.3" }, remove: ["gptcodex.theme"] });
  assert.equal(writes.length, 2);
});

test("startup restores a wiped webview from the library, then mirrors later changes", async () => {
  const library = createFakeLibrary();
  library.settings.set("gptcodex.theme", "dark");
  library.settings.set("gptcodex.presets", "[{\"id\":\"p\"}]");
  const storage = new FakeStorage();
  const realWindow = globalThis.window;
  const realDocument = globalThis.document;
  const listeners = [];
  globalThis.window = {
    go: { backend: { Service: library.service } },
    localStorage: storage,
    addEventListener: (name, fn) => listeners.push([name, fn]),
  };
  globalThis.document = { addEventListener: () => undefined, visibilityState: "visible" };
  const proto = Object.getPrototypeOf(storage);
  const original = { setItem: proto.setItem, removeItem: proto.removeItem, clear: proto.clear };
  try {
    await startSettingsMirror();
    assert.equal(storage.getItem("gptcodex.theme"), "dark");
    assert.equal(storage.getItem("gptcodex.presets"), "[{\"id\":\"p\"}]");
    assert.equal(storage.getItem(SETTINGS_SYNCED_KEY), "1");

    storage.setItem("gptcodex.theme", "light");
    storage.setItem("gptcodex.apiKey", "sk-secret");
    await tick(400);
    assert.equal(library.settings.get("gptcodex.theme"), "light");
    assert.equal(library.settings.has("gptcodex.apiKey"), false);

    storage.removeItem("gptcodex.presets");
    const pagehide = listeners.find(([name]) => name === "pagehide")[1];
    await pagehide();
    assert.equal(library.settings.has("gptcodex.presets"), false);
  } finally {
    Object.assign(proto, original);
    globalThis.window = realWindow;
    globalThis.document = realDocument;
  }
});

test("without an answer from the library nothing is restored or overwritten", async () => {
  const settingsMirror = await import(`../src/lib/settingsMirror.ts?unavailable=${Date.now()}`);
  const library = createFakeLibrary();
  library.settings.set("gptcodex.theme", "dark");
  library.service.LibrarySettings = async () => { throw new Error("not implemented"); };
  const storage = new FakeStorage();
  storage.setItem("gptcodex.theme", "light");
  const realWindow = globalThis.window;
  const proto = Object.getPrototypeOf(storage);
  const setItem = proto.setItem;
  globalThis.window = { go: { backend: { Service: library.service } }, localStorage: storage };
  try {
    await settingsMirror.startSettingsMirror();
    assert.equal(storage.getItem(SETTINGS_SYNCED_KEY), null);
    assert.equal(proto.setItem, setItem, "no hooks are installed");
    assert.equal(library.settings.get("gptcodex.theme"), "dark");
  } finally {
    globalThis.window = realWindow;
  }
});
