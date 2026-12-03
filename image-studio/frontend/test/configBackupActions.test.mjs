import assert from "node:assert/strict";
import test from "node:test";

function installStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  return store;
}

globalThis.window = globalThis.window ?? { go: { backend: { Service: {} } } };
installStorage();

const { createConfigBackupActions } = await import("../src/state/studioStore.configBackup.ts");
const {
  CONFIG_BACKUP_KIND,
  INITIAL_CONFIG_BACKUP_STATE,
  createConfigBackup,
  serializeConfigBackup,
} = await import("../src/lib/configBackup.ts");

const LOCATION = "Documents/ImageStudio/image-studio-config.json";

function profile(id, name = id) {
  return {
    id,
    name,
    provider: "openai",
    apiMode: "responses",
    baseURL: "https://api.example.com/v1",
    textModelID: "gpt-5",
    imageModelID: "gpt-image-1",
    createdAt: 1,
  };
}

function config(overrides = {}) {
  return {
    history: [],
    profiles: [profile("p1", "Main")],
    activeProfileId: "p1",
    aiProfileId: "",
    proxyMode: "system",
    proxyURL: "",
    theme: "dark",
    fontScale: 1,
    outputFormat: "png",
    frameCount: 12,
    frameDurationMs: 80,
    background: "auto",
    outputCompression: 100,
    inputFidelity: "auto",
    imageStyle: "default",
    moderation: "low",
    userIdentifier: "",
    partialImages: 1,
    protectStreamPreview: true,
    autoRetryEnabled: true,
    autoRetryCount: 5,
    promptTemplates: [],
    promptHistory: [],
    presets: [],
    customAspectRatios: [],
    kernelRuntimeMode: "remote",
    keepLogs: false,
    cleanupPreviewCacheOnExit: false,
    ignoredReleaseTag: "",
    autoCheckAppUpdates: true,
    completionSound: { enabled: true, mode: "default", customName: "", customDataURL: "" },
    completionNotification: { enabled: false },
    ...overrides,
  };
}

function backupText(overrides = {}) {
  return serializeConfigBackup(createConfigBackup(config(overrides), "1.4.0", new Date(2026, 11, 3, 18, 20)));
}

function createStore(overrides = {}) {
  const toasts = [];
  const opened = [];
  let state = {
    ...config(),
    configBackup: { ...INITIAL_CONFIG_BACKUP_STATE },
    autoBackupConfig: true,
    openUpstreamConfig: (target) => opened.push(target),
    pushToast: (text, kind = "info", ttl, action) => toasts.push({ text, kind, ttl, action }),
    ...overrides,
  };
  return {
    toasts,
    opened,
    getState: () => state,
    setState: (patch) => {
      state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
    },
  };
}

function createHost(overrides = {}) {
  const host = {
    calls: [],
    written: [],
    confirms: [],
    reloads: 0,
    info: { supported: true, location: LOCATION, lastWrittenAt: 0 },
    own: "",
    picked: null,
    answer: true,
    getInfo: async () => {
      host.calls.push("info");
      return host.info;
    },
    write: async (text) => {
      host.calls.push("write");
      host.written.push(text);
      return LOCATION;
    },
    readOwn: async () => {
      host.calls.push("readOwn");
      return host.own;
    },
    pick: async () => {
      host.calls.push("pick");
      return host.picked;
    },
    usePicked: async () => {
      host.calls.push("usePicked");
    },
    chooseFile: async () => {
      host.calls.push("choose");
      return null;
    },
    confirm: (message) => {
      host.confirms.push(message);
      return host.answer;
    },
    reload: () => {
      host.reloads += 1;
    },
    appVersion: "1.4.0",
    ...overrides,
  };
  return host;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

test("start backs up the current config and later writes only when it changes", async () => {
  installStorage();
  const store = createStore();
  const host = createHost();
  const actions = createConfigBackupActions(store, host, 0);

  await actions.start();
  assert.equal(host.written.length, 1);
  const backup = JSON.parse(host.written[0]);
  assert.equal(backup.kind, CONFIG_BACKUP_KIND);
  assert.equal(backup.appVersion, "1.4.0");
  assert.deepEqual(backup.config.profiles.map((item) => item.id), ["p1"]);
  const state = store.getState().configBackup;
  assert.equal(state.available, true);
  assert.equal(state.supported, true);
  assert.equal(state.location, LOCATION);
  assert.ok(state.lastWrittenAt > 0);

  actions.scheduleAutoBackup();
  await settle();
  assert.equal(host.written.length, 1, "unchanged config is not written again");

  store.setState({ history: [{ id: "h1" }], promptHistory: ["new prompt"] });
  actions.scheduleAutoBackup();
  await settle();
  assert.equal(host.written.length, 1, "history and recent prompts are not part of the backup");

  store.setState({ theme: "light" });
  actions.scheduleAutoBackup();
  await settle();
  assert.equal(host.written.length, 2);
  assert.equal(JSON.parse(host.written[1]).config.settings.theme, "light");
});

test("auto-backup waits for an upstream profile and follows the switch", async () => {
  const storage = installStorage();
  const store = createStore({ profiles: [], activeProfileId: "" });
  const host = createHost();
  const actions = createConfigBackupActions(store, host, 0);

  await actions.start();
  assert.equal(host.written.length, 0, "an empty config never replaces a backup");
  assert.ok(host.calls.includes("readOwn"));

  store.setState({ profiles: [profile("p1")], activeProfileId: "p1" });
  actions.scheduleAutoBackup();
  await settle();
  assert.equal(host.written.length, 1);

  actions.setAutoBackupConfig(false);
  assert.equal(store.getState().autoBackupConfig, false);
  assert.equal(storage.get("gptcodex.autoBackupConfig"), "0");
  store.setState({ theme: "light" });
  actions.scheduleAutoBackup();
  await settle();
  assert.equal(host.written.length, 1);

  actions.setAutoBackupConfig(true);
  assert.equal(storage.has("gptcodex.autoBackupConfig"), false);
  await settle();
  assert.equal(host.written.length, 2);
});

test("nothing is written when the host cannot keep backups", async () => {
  installStorage();
  const store = createStore();
  const host = createHost({ getInfo: async () => null });
  const actions = createConfigBackupActions(store, host, 0);
  await actions.start();
  actions.scheduleAutoBackup();
  await settle();
  assert.equal(store.getState().configBackup.available, false);
  assert.equal(host.written.length, 0);
});

test("Android 9 does not auto-backup until a backup file is chosen", async () => {
  installStorage();
  const store = createStore();
  const host = createHost();
  host.info = { supported: false, location: LOCATION, lastWrittenAt: 0 };
  const actions = createConfigBackupActions(store, host, 0);
  await actions.start();
  store.setState({ theme: "light" });
  actions.scheduleAutoBackup();
  await settle();
  assert.equal(store.getState().configBackup.supported, false);
  assert.equal(host.written.length, 0);
});

test("on Android 9 backing up by hand first asks where the backup goes", async () => {
  installStorage();
  const store = createStore();
  const host = createHost();
  host.info = { supported: false, location: LOCATION, lastWrittenAt: 0 };
  const choices = [null, false, true];
  host.chooseFile = async () => {
    host.calls.push("choose");
    const chosen = choices.shift();
    if (chosen) host.info = { supported: true, location: LOCATION, lastWrittenAt: 0 };
    return chosen;
  };
  const actions = createConfigBackupActions(store, host, 0);
  await actions.start();

  await actions.backupConfigNow();
  assert.equal(host.written.length, 0, "cancelled");
  assert.equal(store.toasts.length, 0);

  await actions.backupConfigNow();
  assert.equal(host.written.length, 0);
  assert.match(store.toasts.at(-1).text, /换一个位置/);

  await actions.backupConfigNow();
  assert.equal(host.written.length, 1);
  assert.equal(store.getState().configBackup.supported, true);
  assert.equal(store.toasts.at(-1).kind, "success");
  assert.equal(store.getState().configBackup.busy, "");
  assert.deepEqual(host.calls.filter((call) => call === "choose").length, 3);

  // 之后自动备份写到选好的文件。
  store.setState({ theme: "light" });
  actions.scheduleAutoBackup();
  await settle();
  assert.equal(host.written.length, 2);
});

test("after its data was cleared the app offers this install's own backup", async () => {
  const storage = installStorage();
  const store = createStore({ profiles: [], activeProfileId: "" });
  const host = createHost();
  host.own = backupText({ profiles: [profile("p1"), profile("p2")], activeProfileId: "p2" });
  const actions = createConfigBackupActions(store, host, 0);

  await actions.start();
  assert.equal(store.toasts.length, 1);
  const offer = store.toasts[0];
  assert.equal(offer.ttl, 0);
  assert.equal(offer.action.label, "恢复");
  assert.match(offer.text, /2026-12-03 18:20 · 2 个上游配置/);

  offer.action.onClick();
  await settle();
  assert.equal(host.confirms.length, 1);
  assert.match(host.confirms[0], /API Key 和历史记录不在备份里/);
  assert.deepEqual(JSON.parse(storage.get("gptcodex.profiles")).map((item) => item.id), ["p1", "p2"]);
  assert.equal(storage.get("gptcodex.activeProfileId"), "p2");
  assert.equal(storage.get("gptcodex.configBackupRestored"), "1");
  assert.equal(host.calls.includes("usePicked"), false, "the app already owns this file");
  assert.equal(host.reloads, 1);
});

test("no restore offer for a fresh install or an empty backup", async () => {
  installStorage();
  for (const own of ["", backupText({ profiles: [], activeProfileId: "" }), "not json"]) {
    const store = createStore({ profiles: [], activeProfileId: "" });
    const host = createHost();
    host.own = own;
    await createConfigBackupActions(store, host, 0).start();
    assert.equal(store.toasts.length, 0, JSON.stringify(own.slice(0, 20)));
  }
});

test("restoring a picked backup keeps writing to that file and reloads", async () => {
  const storage = installStorage();
  const store = createStore();
  const host = createHost();
  host.picked = { name: "image-studio-config.json", text: backupText({ profiles: [profile("old")], activeProfileId: "old", theme: "light" }) };
  const actions = createConfigBackupActions(store, host, 0);
  await actions.start();
  assert.equal(host.written.length, 1);

  await actions.restoreConfigBackup();
  assert.deepEqual(host.calls.slice(-2), ["pick", "usePicked"]);
  assert.equal(host.confirms.length, 1);
  assert.deepEqual(JSON.parse(storage.get("gptcodex.profiles")).map((item) => item.id), ["old"]);
  assert.equal(storage.get("gptcodex.theme"), "light");
  assert.equal(host.reloads, 1);
  assert.equal(store.getState().configBackup.busy, "restore", "buttons stay disabled until the page reloads");

  // 内存里还是旧配置，重新加载前不能把它写回备份。
  store.setState({ fontScale: 1.15 });
  actions.scheduleAutoBackup();
  await actions.flushAutoBackup();
  await actions.backupConfigNow();
  assert.equal(host.written.length, 1);
});

test("a cancelled, declined or unreadable restore changes nothing", async () => {
  const storage = installStorage({ "gptcodex.theme": "dark" });
  const store = createStore();
  const host = createHost();
  const actions = createConfigBackupActions(store, host, 0);

  host.picked = null;
  await actions.restoreConfigBackup();
  assert.equal(host.confirms.length, 0);
  assert.equal(store.toasts.length, 0);

  host.picked = { name: "notes.txt", text: "not json" };
  await actions.restoreConfigBackup();
  assert.equal(host.confirms.length, 0);
  assert.match(store.toasts.at(-1).text, /不是有效的 JSON/);
  assert.equal(store.toasts.at(-1).kind, "error");

  host.picked = { name: "image-studio-config.json", text: backupText({ theme: "light" }) };
  host.answer = false;
  await actions.restoreConfigBackup();
  assert.equal(host.confirms.length, 1);
  assert.equal(storage.get("gptcodex.theme"), "dark");
  assert.equal(host.calls.includes("usePicked"), false);
  assert.equal(host.reloads, 0);
  assert.equal(store.getState().configBackup.busy, "");

  const failing = createHost({ pick: async () => { throw new Error("无法读取所选文件"); } });
  const other = createStore();
  await createConfigBackupActions(other, failing, 0).restoreConfigBackup();
  assert.equal(other.toasts.at(-1).text, "无法读取备份：无法读取所选文件");
  assert.equal(other.getState().configBackup.busy, "");
});

test("the launch after a restore says so and backs up the restored config", async () => {
  const storage = installStorage({ "gptcodex.configBackupRestored": "1" });
  const store = createStore();
  const host = createHost();
  await createConfigBackupActions(store, host, 0).start();
  assert.equal(storage.has("gptcodex.configBackupRestored"), false);
  const notice = store.toasts[0];
  assert.equal(notice.kind, "success");
  assert.match(notice.text, /API Key 不在备份里/);
  notice.action.onClick();
  assert.deepEqual(store.opened, ["app"]);
  assert.equal(host.written.length, 1);
});

test("backing up by hand reports where the backup went or why it failed", async () => {
  installStorage();
  const store = createStore();
  const host = createHost();
  const actions = createConfigBackupActions(store, host, 0);
  await actions.start();

  await actions.backupConfigNow();
  assert.equal(host.written.length, 2, "a manual backup writes even when nothing changed");
  assert.equal(store.toasts.at(-1).text, `配置已备份到 ${LOCATION}`);
  assert.equal(store.getState().configBackup.busy, "");

  host.write = async () => {
    throw new Error("无法写入配置备份");
  };
  await actions.backupConfigNow();
  assert.equal(store.toasts.at(-1).text, "备份失败：无法写入配置备份");
  assert.equal(store.toasts.at(-1).kind, "error");
  assert.equal(store.getState().configBackup.error, "无法写入配置备份");

  const empty = createStore({ profiles: [], activeProfileId: "" });
  const emptyHost = createHost();
  await createConfigBackupActions(empty, emptyHost, 0).backupConfigNow();
  assert.equal(emptyHost.written.length, 0);
  assert.equal(empty.toasts.at(-1).kind, "warn");
});

test("a failed auto-backup is shown in settings without a toast", async () => {
  installStorage();
  const store = createStore();
  const host = createHost({
    write: async () => {
      throw new Error("无法在 Documents 文件夹里创建配置备份");
    },
  });
  await createConfigBackupActions(store, host, 0).start();
  assert.equal(store.getState().configBackup.error, "无法在 Documents 文件夹里创建配置备份");
  assert.equal(store.toasts.length, 0);
});
