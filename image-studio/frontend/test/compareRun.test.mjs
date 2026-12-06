import assert from "node:assert/strict";
import test from "node:test";

const compare = await import("../src/lib/compareRun.ts");

const profile = (id, extra = {}) => ({ id, name: `渠道${id}`, baseURL: `https://${id}.example.com`, provider: "openai", ...extra });

test("compare profile ids are deduplicated, trimmed and capped at four", () => {
  assert.deepEqual(compare.normalizeCompareProfileIds([" a ", "b", "a", "", 3, "c", "d", "e"]), ["a", "b", "c", "d"]);
  assert.deepEqual(compare.normalizeCompareProfileIds("a"), []);
  assert.deepEqual(compare.normalizeCompareProfileIds(null), []);
});

test("toggling a channel adds or removes it, and a fifth one is ignored", () => {
  assert.deepEqual(compare.toggleCompareProfileId(["a"], "b"), ["a", "b"]);
  assert.deepEqual(compare.toggleCompareProfileId(["a", "b"], "a"), ["b"]);
  assert.deepEqual(compare.toggleCompareProfileId(["a", "b", "c", "d"], "e"), ["a", "b", "c", "d"]);
});

test("compare channels follow the channel list order and skip deleted or empty ones", () => {
  const profiles = [profile("a"), profile("b", { baseURL: "  " }), profile("c"), profile("d")];
  const resolved = compare.resolveCompareProfiles(profiles, ["d", "gone", "b", "a"]);
  assert.deepEqual(resolved.map((item) => item.id), ["a", "d"]);
});

test("the batch count becomes images per channel, between one and four", () => {
  assert.equal(compare.comparePerProfile(0), 1);
  assert.equal(compare.comparePerProfile(2), 2);
  assert.equal(compare.comparePerProfile(9), 4);
  assert.equal(compare.comparePerProfile(Number.NaN), 1);
});

test("slots run one row per round and one column per channel", () => {
  const targets = [
    { profileId: "a", name: "A", model: "m1" },
    { profileId: "b", name: "B", model: "m2" },
    { profileId: "c", name: "C", model: "m3" },
  ];
  const layout = compare.buildRunSlotCompare(targets, 2);
  assert.equal(layout.profiles, 3);
  assert.deepEqual(
    Object.keys(layout.labels).map(Number).sort((x, y) => x - y).map((slot) => layout.labels[slot].profileId),
    ["a", "b", "c", "a", "b", "c"],
  );
  assert.equal(compare.compareSlotIndex(1, 1, 3), 4);
});

test("columns line up with the channels when each channel has more than one image", () => {
  assert.equal(compare.compareGridColumns(3, 6), 3);
  assert.equal(compare.compareGridColumns(4, 8), 4);
  assert.equal(compare.compareGridColumns(2, 4), 2);
  // One image each: the ordinary grid (two side by side, four as 2×2).
  assert.equal(compare.compareGridColumns(2, 2), 2);
  assert.equal(compare.compareGridColumns(3, 3), 3);
  assert.equal(compare.compareGridColumns(4, 4), 2);
});

test("a compare run is stopped before sending when it cannot work", () => {
  const ready = (id, extra = {}) => ({ profile: profile(id, extra), apiKey: "sk-test" });
  const base = { loopEnabled: false, batchProcessEnabled: false, hasMask: false };
  assert.equal(compare.compareBlockReason({ ...base, targets: [ready("a"), ready("b")] }), null);
  assert.match(compare.compareBlockReason({ ...base, targets: [ready("a")] }), /至少要勾选两个/);
  assert.match(compare.compareBlockReason({ ...base, loopEnabled: true, targets: [ready("a"), ready("b")] }), /循环出图/);
  assert.match(compare.compareBlockReason({ ...base, batchProcessEnabled: true, targets: [ready("a"), ready("b")] }), /批量处理/);
  assert.match(
    compare.compareBlockReason({ ...base, targets: [ready("a"), { profile: profile("b"), apiKey: " " }] }),
    /「渠道b」还没有填 API Key/,
  );
  const withGoogle = [ready("a"), ready("g", { provider: "google" })];
  assert.equal(compare.compareBlockReason({ ...base, targets: withGoogle }), null);
  assert.match(compare.compareBlockReason({ ...base, hasMask: true, targets: withGoogle }), /「渠道g」是 Google Gemini 渠道，不支持蒙版/);
});
