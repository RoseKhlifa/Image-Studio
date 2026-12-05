import assert from "node:assert/strict";
import test from "node:test";
import "fake-indexeddb/auto";
import * as runStore from "../src/lib/upstreamRunStore.ts";
import { createFakeLibrary } from "./fakeHostLibrary.mjs";

const realWindow = globalThis.window;
const DAY = 24 * 60 * 60 * 1000;
const NOW = 400 * DAY;

function run(id, at, extra = {}) {
  return {
    id,
    jobId: id.split("#")[0],
    at,
    durationMs: 30_000,
    outcome: "success",
    attempt: 1,
    profileId: "p1",
    profileName: "主渠道",
    host: "relay.example.com",
    provider: "openai",
    apiMode: "images",
    model: "gpt-image-2",
    mode: "generate",
    size: "1024x1024",
    tier: "1K",
    quality: "high",
    ...extra,
  };
}

function useHost(service) {
  globalThis.window = service ? { go: { backend: { Service: service } } } : realWindow;
  runStore.resetUpstreamRunStoreForTests();
}

test.beforeEach(async () => {
  useHost(null);
  await runStore.clearUpstreamRuns();
  runStore.resetUpstreamRunStoreForTests();
});

test.after(() => {
  globalThis.window = realWindow;
});

test("on the desktop, requests go to the library and come back newest first", async () => {
  const library = createFakeLibrary();
  useHost(library.service);
  library.runs.set("ancient#1", run("ancient#1", NOW - 91 * DAY));
  // Written by some other version without an outcome: dropped when read.
  library.runs.set("broken#1", { id: "broken#1", at: NOW - 500 });

  await runStore.recordUpstreamRuns([
    run("a#1", NOW - 2_000),
    run("a#2", NOW - 1_000, { outcome: "failure", errorKind: "rate_limited", status: 429, error: "Rate limit reached" }),
  ], NOW);
  await runStore.recordUpstreamRuns([run("b#1", NOW)], NOW);

  assert.deepEqual(library.runDeletes, [NOW - 90 * DAY], "old requests are pruned once per start");
  assert.equal(library.runs.has("ancient#1"), false);
  const loaded = await runStore.loadUpstreamRuns(NOW - 1_500);
  assert.deepEqual(loaded.map((r) => r.id), ["b#1", "a#2"]);
  assert.equal(loaded[1].errorKind, "rate_limited");
  assert.equal(loaded[1].status, 429);
  assert.deepEqual((await runStore.loadUpstreamRuns(0)).map((r) => r.id), ["b#1", "a#2", "a#1"]);
});

test("without a library, requests live in IndexedDB", async () => {
  await runStore.recordUpstreamRuns([run("old#1", NOW - 91 * DAY), run("x#1", NOW - DAY)], NOW);
  await runStore.recordUpstreamRuns([run("y#1", NOW - 10), run("y#2", NOW, { fallback: true, attempt: 1 })], NOW);

  const all = await runStore.loadUpstreamRuns(0);
  assert.deepEqual(all.map((r) => r.id), ["y#2", "y#1", "x#1"], "the request older than 90 days is gone");
  assert.equal(all[0].fallback, true);
  assert.deepEqual((await runStore.loadUpstreamRuns(NOW - 10)).map((r) => r.id), ["y#2", "y#1"]);
  assert.deepEqual((await runStore.loadUpstreamRuns(0, 1)).map((r) => r.id), ["y#2"]);
});

test("listeners hear about new and cleared requests", async () => {
  let calls = 0;
  const off = runStore.onUpstreamRunsChanged(() => { calls += 1; });
  await runStore.recordUpstreamRuns([run("a#1", NOW)], NOW);
  await runStore.recordUpstreamRuns([], NOW);
  assert.equal(calls, 1, "nothing to record, nothing to tell");
  assert.equal(await runStore.clearUpstreamRuns(), 1);
  assert.equal(calls, 2);
  off();
  await runStore.recordUpstreamRuns([run("b#1", NOW)], NOW);
  assert.equal(calls, 2);
});

test("a failed write is reported to the console only", async () => {
  const library = createFakeLibrary();
  library.service.LibraryRunsPut = async () => { throw new Error("disk full"); };
  useHost(library.service);
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    await runStore.recordUpstreamRuns([run("a#1", NOW)], NOW);
  } finally {
    console.warn = realWarn;
  }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /could not save upstream runs/);
  assert.deepEqual(library.runDeletes, [], "nothing is pruned after a failed write");
});
