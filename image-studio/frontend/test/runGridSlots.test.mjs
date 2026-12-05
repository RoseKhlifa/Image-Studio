import assert from "node:assert/strict";
import test from "node:test";

const slots = await import("../src/state/runGridSlots.ts");

function result(index, overrides = {}) {
  return {
    id: `result-${index}`,
    prompt: "cat",
    mode: "generate",
    size: "1024x1024",
    quality: "medium",
    createdAt: 1000 + index,
    previewSlotIndex: index,
    elapsedSec: 12.3,
    ...overrides,
  };
}

function preview(index) {
  return { ...result(index, { id: `preview-job-${index}`, previewOnly: true }) };
}

function input(overrides = {}) {
  return {
    isRunning: true,
    runningJobs: [],
    jobsTotal: 9,
    runSlotCount: 9,
    failures: {},
    results: [],
    previews: [],
    resultGridOpen: true,
    ...overrides,
  };
}

test("live grid keeps its slot count while jobs finish one by one", () => {
  // 9 路跑着:格子数 9。
  const start = slots.deriveRunGrid(input({ runningJobs: ["a", "b", "c", "d", "e", "f", "g"] }));
  assert.equal(start.slotCount, 9);
  assert.equal(start.slots.length, 9);
  assert.ok(start.slots.every((slot) => slot.type === "pending"));

  // 两张出完,只剩 5 路在跑 —— 格子数不能跟着掉。
  const midway = slots.deriveRunGrid(input({
    runningJobs: ["c", "d", "e", "f", "g"],
    results: [result(0), result(1)],
  }));
  assert.equal(midway.slotCount, 9);
  assert.equal(midway.slots.length, 9);
  assert.equal(midway.slots[0].type, "result");
  assert.equal(midway.slots[1].type, "result");
  assert.equal(midway.slots[2].type, "pending");
  assert.equal(midway.okCount, 2);

  // 只剩最后一路:还是 9 格。
  const nearlyDone = slots.deriveRunGrid(input({
    runningJobs: ["g"],
    results: [0, 1, 2, 3, 4, 5, 6, 7].map((index) => result(index)),
  }));
  assert.equal(nearlyDone.slots.length, 9);
  assert.equal(nearlyDone.slots[8].type, "pending");
});

test("out of order completion puts every image back in its own slot", () => {
  const view = slots.deriveRunGrid(input({
    runningJobs: ["a", "b"],
    // 7 号先出,再是 2 号,最后 0 号。
    results: [result(7, { createdAt: 10 }), result(2, { createdAt: 20 }), result(0, { createdAt: 30 })],
    previews: [preview(4)],
  }));
  assert.equal(view.slots.length, 9);
  assert.equal(view.slots[0].type, "result");
  assert.equal(view.slots[0].item.id, "result-0");
  assert.equal(view.slots[2].item.id, "result-2");
  assert.equal(view.slots[7].item.id, "result-7");
  assert.equal(view.slots[4].type, "preview");
  assert.equal(view.slots[1].type, "pending");
  assert.equal(view.slots[3].type, "pending");
});

test("a failed job keeps its slot during the run and in the finished grid", () => {
  const running = slots.deriveRunGrid(input({
    runningJobs: ["a"],
    results: [result(0)],
    failures: { 3: "上游 500" },
  }));
  assert.equal(running.failedCount, 1);
  assert.equal(running.slots[3].type, "failed");
  assert.equal(running.slots[3].message, "上游 500");

  const finished = slots.deriveRunGrid(input({
    isRunning: false,
    runningJobs: [],
    jobsTotal: 0,
    results: [0, 1, 2, 4, 5, 6, 7, 8].map((index) => result(index)),
    failures: { 3: "上游 500" },
  }));
  assert.equal(finished.showing, true);
  assert.equal(finished.live, false);
  // 9 宫格还是 9 格:8 张成品 + 1 格失败,失败那格留在第 4 个位置。
  assert.equal(finished.slots.length, 9);
  assert.equal(finished.slots[3].type, "failed");
  assert.equal(finished.okCount, 8);
  assert.equal(finished.failedCount, 1);
});

test("failed slots cannot be selected: they carry no history item", () => {
  const view = slots.buildLiveRunSlots(2, [], [], { 1: "超时" });
  assert.equal(view[1].type, "failed");
  assert.equal(view[1].item, undefined);
});

test("finished grid without failures keeps the old plain item layout", () => {
  const view = slots.deriveRunGrid(input({
    isRunning: false,
    runningJobs: [],
    jobsTotal: 0,
    results: [result(0), result(1)],
  }));
  assert.equal(view.slots, undefined);
  assert.equal(view.showing, true);
});

test("one successful image plus one failure still opens the grid", () => {
  const view = slots.deriveRunGrid(input({
    isRunning: false,
    runningJobs: [],
    jobsTotal: 0,
    runSlotCount: 2,
    results: [result(0)],
    failures: { 1: "内容被拦" },
  }));
  assert.equal(view.showing, true);
  assert.equal(view.slots.length, 2);
  assert.equal(view.slots[1].type, "failed");
});

test("nothing to show when the run produced a single image and no failures", () => {
  const view = slots.deriveRunGrid(input({
    isRunning: false,
    runningJobs: [],
    jobsTotal: 0,
    runSlotCount: 1,
    results: [result(0)],
  }));
  assert.equal(view.showing, false);
});

test("loop mode recycles slots: fewer slots than results", () => {
  // 循环出图:共 10 张,并发 2 —— 格子只有 2 个,最新的那张占住格子。
  const live = slots.deriveRunGrid(input({
    jobsTotal: 10,
    runSlotCount: 2,
    runningJobs: ["a", "b"],
    results: [
      result(0, { id: "old-0", createdAt: 10 }),
      result(1, { id: "old-1", createdAt: 20 }),
      result(0, { id: "new-0", createdAt: 30 }),
    ],
  }));
  assert.equal(live.slots.length, 2);
  assert.equal(live.slots[0].item.id, "new-0");
  assert.equal(live.totalCount, 10);

  // 跑完之后成品数超过格子数:按出图顺序铺,失败挂在最后。
  const finished = slots.deriveRunGrid(input({
    isRunning: false,
    runningJobs: [],
    jobsTotal: 0,
    runSlotCount: 2,
    results: [result(0, { id: "a" }), result(1, { id: "b" }), result(0, { id: "c" })],
    failures: { 1: "上游超时" },
  }));
  assert.equal(finished.slots.length, 4);
  assert.deepEqual(finished.slots.map((slot) => slot.type), ["result", "result", "result", "failed"]);
});

test("a stale runSlotCount never shrinks the grid below what the items need", () => {
  const view = slots.deriveRunGrid(input({
    runSlotCount: 0,
    runningJobs: ["a"],
    results: [result(5)],
    failures: { 7: "坏了" },
  }));
  assert.equal(view.slotCount, 8);
  assert.equal(view.slots.length, 8);
  assert.equal(view.slots[5].type, "result");
  assert.equal(view.slots[7].type, "failed");
});

test("items without a slot index fall into the first free slot", () => {
  const view = slots.buildLiveRunSlots(
    3,
    [result(0, { previewSlotIndex: undefined }), result(1, { previewSlotIndex: undefined })],
    [],
    {},
  );
  assert.deepEqual(view.map((slot) => slot.type), ["result", "result", "pending"]);
});

test("grid columns: 1-1, 2-2, 3-3, 4-2x2, 5..9-3, more-4", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 16].map(slots.runGridColumns), [1, 2, 3, 2, 3, 3, 3, 3, 3, 4, 4]);
});

test("run grid title counts failures and stays empty once the run is over", () => {
  const running = slots.deriveRunGrid(input({
    runningJobs: ["a", "b", "c"],
    results: [result(0), result(1)],
    failures: { 2: "上游 500" },
  }));
  assert.equal(slots.runGridTitle(running), "当前并发预览 · 3 路 · 2/9 · 失败 1");
  const finished = slots.deriveRunGrid(input({ isRunning: false, runningJobs: [], jobsTotal: 0, results: [result(0), result(1)] }));
  assert.equal(slots.runGridTitle(finished), undefined);
});
