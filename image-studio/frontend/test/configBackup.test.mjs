import assert from "node:assert/strict";
import test from "node:test";

const realLocalStorage = globalThis.localStorage;
const realWindow = globalThis.window;

function installStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  return store;
}

test.beforeEach(() => {
  globalThis.window = { go: { backend: { Service: {} } } };
});

test.afterEach(() => {
  globalThis.localStorage = realLocalStorage;
  globalThis.window = realWindow;
});

const {
  CONFIG_BACKUP_KIND,
  applyConfigBackup,
  createConfigBackup,
  formatConfigBackupTime,
  parseConfigBackup,
  serializeConfigBackup,
} = await import("../src/lib/configBackup.ts");
const { configSnapshotFingerprint, configSnapshotInputChanged } = await import("../src/lib/compatState.ts");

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

function exportInput(overrides = {}) {
  return {
    history: [{ id: "h1", prompt: "a cat in the history", mode: "generate", size: "1024x1024", quality: "high", createdAt: 1, imageB64: "AAAA" }],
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
    promptHistory: ["a recent prompt"],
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

test("a config backup keeps settings and profiles but no history or recent prompts", () => {
  installStorage();
  const backup = createConfigBackup(exportInput(), "1.4.0", new Date("2026-12-03T10:20:00Z"));
  assert.equal(backup.kind, CONFIG_BACKUP_KIND);
  assert.equal(backup.version, 1);
  assert.equal(backup.createdAt, "2026-12-03T10:20:00.000Z");
  assert.equal(backup.appVersion, "1.4.0");
  assert.equal(typeof backup.platform, "string");
  assert.equal(backup.config.client, "config-backup");
  assert.deepEqual(backup.config.profiles.map((item) => item.id), ["p1"]);
  assert.equal(backup.config.activeProfileId, "p1");
  assert.equal(backup.config.settings.theme, "dark");
  assert.equal("history" in backup.config, false);
  assert.equal("historyFull" in backup.config, false);
  assert.equal("promptHistory" in backup.config.settings, false);

  const text = serializeConfigBackup(backup);
  assert.ok(text.endsWith("\n"));
  assert.equal(text.includes("a cat in the history"), false);
  assert.equal(text.includes("a recent prompt"), false);
  assert.deepEqual(parseConfigBackup(text), JSON.parse(text));
});

test("restoring a backup replaces settings and profiles but keeps local recent prompts", () => {
  installStorage({ "gptcodex.theme": "dark" });
  const text = serializeConfigBackup(createConfigBackup(exportInput({ profiles: [profile("p1"), profile("p2")], activeProfileId: "p2" }), "1.4.0"));

  // A fresh install that already has a recent prompt and a light theme.
  const storage = installStorage({ "gptcodex.promptHistory": JSON.stringify(["local prompt"]), "gptcodex.theme": "light" });
  const applied = applyConfigBackup(parseConfigBackup(text));
  assert.deepEqual(applied.profiles.map((item) => item.id), ["p1", "p2"]);
  assert.deepEqual(JSON.parse(storage.get("gptcodex.profiles")).map((item) => item.id), ["p1", "p2"]);
  assert.equal(storage.get("gptcodex.activeProfileId"), "p2");
  assert.equal(storage.get("gptcodex.theme"), "dark");
  assert.deepEqual(JSON.parse(storage.get("gptcodex.promptHistory")), ["local prompt"]);
});

test("parseConfigBackup says why a file cannot be restored", () => {
  const cases = [
    ["not json", /不是有效的 JSON/],
    [JSON.stringify({ profiles: [] }), /不是 Image Studio 的配置备份/],
    [JSON.stringify({ kind: CONFIG_BACKUP_KIND, version: 2, config: {} }), /更新的版本/],
    [JSON.stringify({ kind: CONFIG_BACKUP_KIND, version: "1", config: {} }), /无法识别/],
    [JSON.stringify({ kind: CONFIG_BACKUP_KIND, version: 1 }), /缺少配置内容/],
  ];
  for (const [text, message] of cases) {
    assert.throws(() => parseConfigBackup(text), message, text);
  }
});

test("the config fingerprint ignores history and recent prompts", () => {
  installStorage();
  const base = exportInput();
  const fingerprint = configSnapshotFingerprint(base);
  assert.equal(configSnapshotFingerprint({ ...base, history: [], promptHistory: ["another prompt"] }), fingerprint);
  assert.notEqual(configSnapshotFingerprint({ ...base, theme: "light" }), fingerprint);
  assert.notEqual(configSnapshotFingerprint({ ...base, profiles: [profile("p1", "Renamed")] }), fingerprint);
});

test("only replaced settings or profiles count as a config change", () => {
  const base = exportInput();
  assert.equal(configSnapshotInputChanged({ ...base }, base), false);
  assert.equal(configSnapshotInputChanged({ ...base, history: [], promptHistory: [] }, base), false);
  assert.equal(configSnapshotInputChanged({ ...base, theme: "light" }, base), true);
  assert.equal(configSnapshotInputChanged({ ...base, profiles: [...base.profiles] }, base), true);
});

test("formatConfigBackupTime shows local minutes", () => {
  assert.equal(formatConfigBackupTime(""), "");
  assert.equal(formatConfigBackupTime("yesterday"), "");
  assert.equal(formatConfigBackupTime(new Date(2026, 11, 3, 8, 5).getTime()), "2026-12-03 08:05");
  assert.match(formatConfigBackupTime("2026-12-03T10:20:00Z"), /^2026-12-03 \d{2}:20$/);
});
