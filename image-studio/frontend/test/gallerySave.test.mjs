import test from "node:test";
import assert from "node:assert/strict";
import { originalForSave, saveGrid } from "../src/lib/gallerySave.ts";

test("preview bytes never become originals, including after memory eviction", async () => {
  const item = { id: "a", previewOnly: true, imageB64: "thumbnail", savedPath: "memory://image/a" };
  const miss = async () => { throw Error("evicted"); };
  assert.deepEqual(await originalForSave(item, miss, async id => id + "-original"), { data: "a-original" });
  await assert.rejects(originalForSave(item, miss, async () => ""), /原图/);
  assert.deepEqual(await originalForSave({...item, savedPath: "/full.jpg"}, miss, miss), {path: "/full.jpg"});
});

test("save each grid item serially and report partial failures", async () => {
  for (const n of [2, 9]) {
    const items = Array.from({length:n}, (_, id) => ({id}));
    const seen = [];
    assert.equal(await saveGrid(items, async item => { seen.push(item); return "uri"; }), n);
    assert.deepEqual(seen, items);
    await assert.rejects(saveGrid(items, async item => item.id ? "uri" : ""), new RegExp((n-1) + "/" + n));
  }
});
