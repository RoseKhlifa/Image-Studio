import assert from "node:assert/strict";
import test from "node:test";
import { mergeTurns } from "../src/state/androidTurns.ts";

const image = (id, turnId, batchIndex = 0, createdAt = 5) =>
  ({ id, turnId, batchIndex, createdAt, sessionId: "a", prompt: "same", previewSlotIndex: batchIndex % 2 });

test("turns use session and turn identity, earliest time and stable ties", () => {
  const turns = mergeTurns("a", [image("1", "b"), image("2", "a"), image("3"), image("4"),
    image("5", "early", 0, 10), image("6", "early", 1, 1), { ...image("7", "a"), sessionId: "b" }], []);
  assert.deepEqual(turns.map(t => t.id), ["early", "3", "4", "a", "b"]);
  assert.equal(turns[0].at, 1);
  assert.deepEqual(turns[0].results.map(i => i.id), ["5", "6"]);
  assert.equal(turns[3].results.length, 1);
});

test("99 images survive slot reuse, partial failure drops previews and deduplicates", () => {
  const images = Array.from({ length: 99 }, (_, i) => image(String(i), "x", i));
  const live = { id: "x", sessionId: "a", prompt: "same", at: 1, status: "partial", failures: { 0: "503" },
    results: [images[0], image("preview-1", "x")] };
  const [turn] = mergeTurns("a", [...images].reverse(), [live]);
  assert.deepEqual(turn.results, images);
  assert.equal(turn.failures[0], "503");
});
