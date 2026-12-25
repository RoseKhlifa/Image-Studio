import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import "fake-indexeddb/auto";

const code = await build({
  stdin: { contents: 'export * from "./src/lib/androidSessionIndex"; export * as db from "./src/lib/historyIndexedDB";', resolveDir: process.cwd() },
  bundle: true, platform: "node", format: "esm", write: false, define: { "import.meta.env": "{}" },
});
const { db, SessionIndex, resumeId, metadataStorage, titleFor, CHAT_KEY } = await import("data:text/javascript;base64," + Buffer.from(code.outputFiles[0].text).toString("base64"));

test("cold start excludes future, missing and exactly 24h old sessions", () => {
  const last = { id: "a", activeAt: 1 };
  const meta = { sessions: [{ id: "a" }], last };
  assert.equal(resumeId(meta, 1), "a");
  assert.equal(resumeId(meta, 86400000), "a");
  for (const now of [0, 86400001]) assert.equal(resumeId(meta, now), undefined);
  assert.equal(resumeId({ sessions: [], last }, 2), undefined);
  assert.equal(titleFor("🌻".repeat(19)), "🌻".repeat(18));
  assert.equal(titleFor("山。海"), "山");
});

test("bad data, unknown version and quota errors switch to memory and warn once", () => {
  assert.equal(CHAT_KEY, "gptcodex.android.chat.v1");
  for (const raw of ["{", '{"version":2}', '{"version":1,"sessions":[{}]}', null]) {
    let warnings = 0, writes = 0;
    globalThis.localStorage = { getItem: () => raw, setItem() { writes++; throw Error("quota"); } };
    const storage = metadataStorage(() => warnings++);
    const value = storage.read();
    storage.write(value);
    storage.write(value);
    assert.equal(warnings, 1);
    assert.equal(writes, raw === null ? 1 : 0);
  }
});

test("scan v3 across page boundaries, bootstrap takes priority and archive stays visible", async () => {
  const rows = Array.from({ length: 218 }, (_, i) => ({ id: String(i), createdAt: i + 1, prompt: "cat",
    mode: "generate", sessionId: i === 0 ? undefined : i === 1 ? " " : "session", turnId: "batch" }));
  await db.persistHistoryItems(rows);
  const index = new SessionIndex();
  const states = [];
  await index.scan([{ ...rows[217], prompt: "live" }], () => states.push(index.complete));
  assert.deepEqual(states, [false, false, false, true]);
  const q = { keyword: "", mode: "all", scope: "all", offset: 0, limit: 3 };
  const all = await index.query(q);
  assert.equal(all.total, 218);
  assert.equal(all.items[0].prompt, "live");
  assert.equal((await index.query({ ...q, scope: "archive" })).total, 2);
  assert.deepEqual((await index.query({ ...q, scope: "session", sessionId: "session", offset: 99 })).items.map(i => i.id), ["118","117","116"]);
  assert.equal((await index.query({ ...q, from: 2, to: 4, keyword: "CAT" })).total, 3);
  assert.equal((await indexedDB.databases()).find(d => d.name === "image-studio").version, 3);
  await db.removeHistoryItem("217");
  await index.scan([], () => {});
  assert.equal(index.summaries().get("session").last.id, "216");
});

test("session mode survives a round trip and old sessions read as agent", () => {
  const raw = JSON.stringify({ version: 1, sessions: [
    { id: "old", title: "旧", createdAt: 1, updatedAt: 1 },
    { id: "b", title: "工作台", createdAt: 2, updatedAt: 2, mode: "bench" },
    { id: "x", title: "未知", createdAt: 3, updatedAt: 3, mode: "weird" },
  ] });
  let stored = raw;
  globalThis.localStorage = { getItem: () => stored, setItem(_k, v) { stored = v; } };
  const storage = metadataStorage(() => assert.fail("must not warn"));
  const meta = storage.read();
  assert.deepEqual(meta.sessions.map(s => s.mode), ["agent", "bench", "agent"]);
  storage.write(meta);
  assert.deepEqual(storage.read().sessions.map(s => s.mode), ["agent", "bench", "agent"]);
});
