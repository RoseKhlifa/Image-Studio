import assert from "node:assert/strict";
import test from "node:test";

const {
  HISTORY_ENTRIES_PER_LOAD,
  HISTORY_MAX_PAGES_PER_LOAD,
  loadMoreHistoryEntries,
} = await import("../src/components/history/historyPaging.ts");

// A store that pages through `prompts` (one per record, newest first) and
// shows one entry per distinct prompt, like the history list.
function fakeHistory(prompts, { pageSize = 18, loaded = 18 } = {}) {
  const state = { loaded: Math.min(loaded, prompts.length), requests: 0 };
  return {
    state,
    loadPage: async () => {
      state.requests += 1;
      state.loaded = Math.min(prompts.length, state.loaded + pageSize);
    },
    readState: () => ({
      recordCount: state.loaded,
      hasMore: state.loaded < prompts.length,
      entryCount: new Set(prompts.slice(0, state.loaded)).size,
    }),
  };
}

const run = (prompt, count) => Array.from({ length: count }, () => prompt);
const distinct = (prefix, count) => Array.from({ length: count }, (_, index) => `${prefix}${index}`);

test("one load keeps paging through a long same-prompt run until the list grows", async () => {
  // 3 entries on screen, then 100 images of one prompt, then distinct prompts.
  const history = fakeHistory([...run("a", 6), ...run("b", 6), ...run("c", 6), ...run("d", 100), ...distinct("e", 60)]);
  const pages = await loadMoreHistoryEntries(history);
  const after = history.readState();
  assert.ok(after.entryCount >= 3 + HISTORY_ENTRIES_PER_LOAD, `entries: ${after.entryCount}`);
  assert.equal(pages, 7);
  assert.equal(history.state.requests, 7);
  assert.equal(after.hasMore, true);
});

test("a load stops as soon as the list has grown enough", async () => {
  const history = fakeHistory(distinct("p", 100));
  assert.equal(await loadMoreHistoryEntries(history), 1);
  assert.equal(history.readState().entryCount, 36);
});

test("a load stops when history runs out", async () => {
  const history = fakeHistory(run("same", 50));
  assert.equal(await loadMoreHistoryEntries(history), 2);
  assert.equal(history.readState().hasMore, false);
});

test("a load is capped, and the next one carries on", async () => {
  const history = fakeHistory(run("same", 5000));
  assert.equal(await loadMoreHistoryEntries(history), HISTORY_MAX_PAGES_PER_LOAD);
  assert.equal(history.state.loaded, 18 + 18 * HISTORY_MAX_PAGES_PER_LOAD);
  assert.equal(await loadMoreHistoryEntries(history), HISTORY_MAX_PAGES_PER_LOAD);
});

test("a page that brings nothing new ends the load instead of spinning", async () => {
  let requests = 0;
  const pages = await loadMoreHistoryEntries({
    loadPage: async () => { requests += 1; },
    readState: () => ({ recordCount: 18, hasMore: true, entryCount: 1 }),
  });
  assert.equal(pages, 1);
  assert.equal(requests, 1);
});

test("nothing is requested when everything is loaded", async () => {
  const history = fakeHistory(distinct("p", 10));
  assert.equal(await loadMoreHistoryEntries(history), 0);
  assert.equal(history.state.requests, 0);
});
