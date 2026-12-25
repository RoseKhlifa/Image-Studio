import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import "fake-indexeddb/auto";

const dir = await mkdtemp(tmpdir() + "/chat-submit-");
await build({
  stdin: {
    contents: `export { useSessions } from "./src/platform/android/ui/sessions";
      export { useStudioStore as store } from "./src/state/studioStore";
      export { emitLocalEvent as emit } from "./src/platform/runtime/hostEvents";
      export { retryDraft, captureChat } from "./src/state/androidChatActions";
      export { registerUIConfirm } from "./src/state/uiConfirm";
      export { sanitizeHistoryForExport } from "./src/lib/security";
      export * as storage from "./src/lib/storage";`,
    resolveDir: process.cwd(),
  },
  outfile: dir + "/store.mjs", bundle: true, format: "esm", platform: "node",
  define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: "windows", PACKAGE_VERSION: "test" }) },
});
test.after(() => rm(dir, { recursive: true, force: true }));
const prefs = new Map();
globalThis.localStorage = {
  getItem: key => prefs.get(key) ?? null,
  setItem: (key, value) => prefs.set(key, value),
  removeItem: key => prefs.delete(key),
};
globalThis.document = { visibilityState: "visible", querySelector: () => null };
const requests = [];
let incoming;
function submit(options) {
  requests.push(options);
  return { jobId: options.requestedJobId };
}
globalThis.window = { runtime: {}, go: { backend: { Service: {
  Generate: submit, Edit: submit, Cancel() {},
  GetStoredAPIKey: () => "backup-key",
  ImportHistoryFromFile: () => JSON.stringify({ items: incoming }),
  RegisterImportedImageAsset: path => ({ previewUrl: "file:" + path }),
} } } };
const { useSessions, store, emit, registerUIConfirm, captureChat, retryDraft, sanitizeHistoryForExport, storage } = await import(dir + "/store.mjs");
const chat = useSessions.getState;
const state = store.getState;
const profiles = ["a","b"].map((id, i) => ({
  id, name: id, provider: "openai", apiMode: "images", requestPolicy: "openai",
  baseURL: "https://" + id + ".invalid", imageModelID: "gpt-image-" + (i+1),
  textModelID: "", reasoningEffort: "xhigh", concurrencyLimit: 0, createdAt: 1, fallbackProfileId: i ? "" : "b",
}));
store.setState({ apiKey: "key-a", baseURL: profiles[0].baseURL, profiles, activeProfileId: "a",
  imageModelID: "gpt-image-1", apiMode: "images", savePromptSuppressed: true, pushToast() {} });
state().newWorkspace();
await chat().init();
const result = (request = requests.at(-1)) => emit("result:" + request.requestedJobId, {
  mode: request.mode, prompt: request.prompt, outputFormat: "png", imageB64: "AQID",
  savedPath: "/tmp/" + request.requestedJobId + ".png",
});
async function wait(check) {
  const end = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > end) throw Error(state().errorMessage || "timed out");
    await delay(3);
  }
}
test("confirmation cancellation, repeated click and workspace lock create no turn", async () => {
  let resolve;
  const off = registerUIConfirm(() => new Promise(done => { resolve = done; }));
  store.setState({ prompt: "{a|b|c|d|e}" });
  const pending = chat().send();
  await chat().send();
  assert.equal(await chat().activate(), false);
  await wait(() => resolve);
  resolve(false);
  await pending;
  off();
  assert.equal(requests.length, 0);
  assert.equal(chat().turns.length, 0);
  assert.equal(chat().busy, false);
});

test("empty tray generates, background fallback stays in its session, legacy submission has no chat", async () => {
  const a = chat().current;
  chat().rename(a, "user title");
  store.setState({ prompt: "same", mode: "edit", currentImage: { id: "canvas", savedPath: "/tmp/other" },
    editSourceMode: "batch", maskDataURL: "mask" });
  await chat().send();
  assert.equal(requests.length, 0);
  store.setState({ maskDataURL: null });
  assert.equal(captureChat(state()).editSourceMode, "manual");
  await chat().send();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].imagePaths?.length ?? 0, 0);
  assert.doesNotMatch(JSON.stringify([requests, state().lastPayload]), /sessionId|turnId|parentItemId/);
  assert.equal(chat().sessions[0].title, "user title");
  await Promise.resolve();
  const turns = chat().turns;
  const id = requests[0].requestedJobId;
  emit("progress:" + id, { elapsed: 1 });
  emit("log:" + id, "receiving");
  store.setState({ streamPreviews: { [id]: { jobId: id, previewUrl: "/live" } } });
  await Promise.resolve();
  assert.equal(chat().turns, turns, "live status must not rebuild conversation history");
  await chat().activate();
  const b = chat().current;
  assert.notEqual(a,b);
  assert.ok(chat().running.has(a));
  emit("log:" + requests[0].requestedJobId, "切换到备用上游");
  result();
  await wait(() => !chat().running.size);
  assert.equal(chat().turns.length, 0);
  assert.equal(state().currentImage, null);
  assert.equal(JSON.parse(prefs.get("gptcodex.android.chat.v1")).last.id, b);
  const item = state().history[0];
  assert.equal(item.mode, "generate");
  assert.equal(item.sessionId, a);
  assert.equal(item.upstreamProfileId, "b");
  assert.equal(state().activeProfileId, "a");
  await chat().activate(a);
  await wait(() => chat().turns[0]?.results.length);
  assert.equal(chat().turns[0].id, item.turnId);
  store.setState({ mode: "generate", prompt: "legacy" });
  await state().submit();
  result();
  await wait(() => !state().isRunning);
  assert.ok(!("sessionId" in state().history[0]));
});

test("append deduplicates, history reorders to first and edit provenance stays local", async () => {
  const item = state().history.find(i => i.sessionId);
  const gallery = { path: "/tmp/a", name: "a", size: 4 };
  chat().append([gallery, gallery, { ...gallery, path: item.savedPath }]);
  assert.equal(state().size, "auto");
  assert.equal(state().sources.length, 2);
  assert.equal(await chat().attach(item), true);
  assert.equal(state().sources[0].originHistoryId, item.id);
  store.setState({ maskTargetPath: item.savedPath, strokes: [{}] });
  state().reorderSources(1, 0);
  assert.throws(() => captureChat(state()));
  state().reorderSources(1, 0);
  store.setState({ maskTargetPath: null, strokes: [], prompt: "edit it" });
  await chat().send();
  assert.equal(state().prompt, "", "a sent message leaves the composer");
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /originHistoryId/);
  result();
  await wait(() => !chat().running.size);
  const edit = state().history[0];
  assert.equal(edit.parentItemId, item.id);
  assert.equal(edit.parentId, item.savedPath);
  assert.notEqual(edit.turnId, item.turnId);
  await chat().rerun(edit);
  result();
  await wait(() => !chat().running.size);
  assert.equal(state().history[0].parentItemId, item.id);
  await chat().rerun(item);
  assert.equal(state().sources.length, 0);
  result();
  await wait(() => !chat().running.size);
  assert.equal(state().history[0].mode, "generate");
});

test("partial failure retries original creative fields with current credentials and new id", async () => {
  store.setState({ batchCount: 2, prompt: "two" });
  const draft = retryDraft(captureChat(state()));
  assert.doesNotMatch(JSON.stringify(draft), /apiKey|profiles|baseURL|lastPayload|requestPolicy/);
  await chat().send();
  result(requests.at(-2));
  emit("error:" + requests.at(-1).requestedJobId, { message: "HTTP 503", rawPath: "raw" });
  await wait(() => !chat().running.size);
  const partial = chat().turns.find(t => t.status === "partial");
  assert.equal(partial.results.length, 1);
  assert.equal(partial.failures[1], "HTTP 503");
  store.setState({ apiKey: "changed", prompt: "changed", activeProfileId: "b", baseURL: profiles[1].baseURL });
  await chat().retry(partial.id);
  assert.equal(requests.at(-1).apiKey, "changed");
  assert.equal(requests.at(-1).prompt, "two");
  result(requests.at(-2));
  await chat().cancel();
  await wait(() => !chat().running.size);
  const stopped = chat().turns.find(t => t.status === "cancelled");
  assert.notEqual(stopped.id, partial.id);
  assert.equal(stopped.results.length, 1);
});

test("import old and new JSON, skip unusable and duplicate, remove cover and clear titles", async () => {
  const base = { ...state().history[0], sessionId: "imported", previewUrl: "preview", createdAt: 1, id: "first" };
  const safe = sanitizeHistoryForExport(base);
  assert.equal(safe.savedPath, undefined);
  assert.equal(safe.turnId, base.turnId);
  incoming = [safe, safe, { ...safe, id: "last", createdAt: 2 }, { ...safe, id: "bad", previewUrl: "" },
    { ...safe, id: "legacy", sessionId: undefined }];
  await state().importHistory();
  const imported = () => chat().sessions.find(s => s.id === "imported");
  await wait(() => imported()?.coverItemId === "last");
  const query = { mode: "all", keyword: "", offset: 0, limit: 100 };
  assert.equal((await chat().query({ ...query, scope: "session", sessionId: "imported" })).total, 2);
  assert.ok((await chat().query({ ...query, scope: "archive" })).items.some(i => i.id === "legacy"));
  await state().deleteHistoryItem("last");
  await wait(() => imported()?.coverItemId === "first");
  await state().clearHistory();
  await wait(() => !imported());
  assert.equal(chat().turns.length, 0);
  assert.ok(chat().sessions.every(s => s.title === "新对话"));
  await storage.historyWritesSettled();
});

test("canvas draft stays with its workspace, no empty workspace buildup", async () => {
  const a = chat().current;
  const currentImage = { id: "local", savedPath: "/tmp/local" };
  store.setState({ currentImage, maskTargetPath: currentImage.savedPath, maskDataURL: "mask", undoStack: [{}] });
  await chat().activate();
  const size = state().workspaces.length;
  await chat().activate();
  assert.equal(state().workspaces.length, size);
  assert.equal(state().maskDataURL, null);
  await chat().activate(a);
  assert.equal(state().currentImage.id, "local");
  assert.equal(state().maskDataURL, "mask");
  assert.equal(state().undoStack.length, 1);
  store.setState({ maskDataURL: null, maskTargetPath: null, undoStack: [] });
});

test("99 loop jobs reuse two slots without finishing the turn between waves", async () => {
  const start = requests.length;
  store.setState({ prompt: "loop", loopGeneration: { enabled: true, totalCount: 99, concurrency: 2,
    autoSave: false, autoSaveDir: "", livePreview: false } });
  await chat().send();
  for (let i = 0; i < 99; i++) {
    await wait(() => requests[start + i]);
    assert.ok(chat().running.has(chat().current));
    result(requests[start + i]);
  }
  await wait(() => !chat().running.size);
  const turn = chat().turns.find(t => t.prompt === "loop");
  assert.equal(turn.status, "done");
  assert.equal(turn.results.length, 99);
  assert.equal(new Set(turn.results.map(item => item.previewSlotIndex)).size, 2);
});

test("a workspace change during confirmation aborts before starting", async () => {
  const previous = state().activeWorkspaceId;
  const count = requests.length;
  const off = registerUIConfirm(async () => {
    state().newWorkspace();
    return true;
  });
  store.setState({ loopGeneration: { enabled: false }, batchCount: 1, prompt: "{a|b|c|d|e}" });
  await chat().send();
  off();
  assert.equal(requests.length, count);
  assert.equal(chat().running.size, 0);
  assert.equal(chat().busy, false);
  state().switchWorkspace(previous);
});

test("missing historical edit references block rerun and parameters follow the tray", async () => {
  const count = requests.length;
  const item = { ...state().history[0], mode: "edit", sourcePaths: [], parentId: undefined };
  state().applyHistoryParams(item);
  assert.equal(state().mode, "generate");
  await chat().rerun(item);
  assert.equal(requests.length, count);
});
