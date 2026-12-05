import type { HistoryItem } from "../types/domain";

// 一次运行里画布网格的格子。每个格子对应运行开始时分配的 previewSlotIndex,
// 所以同一路任务从「等待」到「预览中」再到成品都停在原位。
export type BatchGridSlot =
  | { type: "result"; item: HistoryItem }
  | { type: "preview"; item: HistoryItem }
  | { type: "failed"; id: string; index: number; message: string }
  | { type: "pending"; id: string };

// 格子序号 → 一行失败原因。循环出图会复用格子,所以新任务占用某个格子时
// 仓库会把这一项清掉(见 studioStore 的 clearRunSlotFailure)。
export type RunSlotFailures = Record<number, string>;

export type RunGridInput = {
  isRunning: boolean;
  runningJobs: readonly string[];
  jobsTotal: number;
  // 运行开始时定下的格子数(并发路数)。运行期间不变,下一次运行才重置。
  runSlotCount: number;
  failures: RunSlotFailures | undefined | null;
  // 本批已出的成品,按 createdAt 升序。
  results: readonly HistoryItem[];
  // 流式预览的临时图。
  previews: readonly HistoryItem[];
  resultGridOpen: boolean;
};

export type RunGridView = {
  // 是否要在画布上盖网格。
  showing: boolean;
  // 运行中(等待 / 预览 / 失败混排),否则是本批结果。
  live: boolean;
  // 传给网格组件的格子;undefined 表示直接按 items 铺(和以前一样)。
  slots: BatchGridSlot[] | undefined;
  slotCount: number;
  okCount: number;
  failedCount: number;
  runningCount: number;
  totalCount: number;
};

type FailureEntry = { index: number; message: string };

export function runSlotFailureEntries(failures: RunSlotFailures | undefined | null): FailureEntry[] {
  if (!failures) return [];
  const entries: FailureEntry[] = [];
  for (const [key, message] of Object.entries(failures)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0) continue;
    entries.push({ index, message: typeof message === "string" ? message : String(message ?? "") });
  }
  return entries.sort((a, b) => a.index - b.index);
}

function failedSlot(entry: FailureEntry): BatchGridSlot {
  return { type: "failed", id: `failed-${entry.index}`, index: entry.index, message: entry.message };
}

function highestSlotIndex(input: Pick<RunGridInput, "results" | "previews"> & { failed: FailureEntry[] }): number {
  let highest = -1;
  for (const item of input.results) {
    if (typeof item.previewSlotIndex === "number" && item.previewSlotIndex > highest) highest = item.previewSlotIndex;
  }
  for (const item of input.previews) {
    if (typeof item.previewSlotIndex === "number" && item.previewSlotIndex > highest) highest = item.previewSlotIndex;
  }
  for (const entry of input.failed) {
    if (entry.index > highest) highest = entry.index;
  }
  return highest;
}

function slotIndexFor(item: HistoryItem, slots: BatchGridSlot[]): number {
  if (typeof item.previewSlotIndex === "number") return item.previewSlotIndex;
  return slots.findIndex((slot) => slot.type === "pending");
}

// 运行中的网格:格子数固定,成品 / 预览 / 失败各自落回自己的位置。先铺失败,
// 成品只填还在「等待」的格子,预览帧总是盖最新的一帧。
export function buildLiveRunSlots(
  slotCount: number,
  results: readonly HistoryItem[],
  previews: readonly HistoryItem[],
  failures: RunSlotFailures | undefined | null,
): BatchGridSlot[] {
  const slots: BatchGridSlot[] = Array.from(
    { length: Math.max(0, slotCount) },
    (_, index) => ({ type: "pending", id: `pending-${index}` }),
  );
  for (const entry of runSlotFailureEntries(failures)) {
    if (entry.index < slots.length) slots[entry.index] = failedSlot(entry);
  }
  // 倒序:同一个格子被复用时(循环出图)留最新那张。
  for (const item of [...results].reverse()) {
    const index = slotIndexFor(item, slots);
    if (index >= 0 && index < slots.length && slots[index].type === "pending") {
      slots[index] = { type: "result", item };
    }
  }
  for (const item of previews) {
    const index = slotIndexFor(item, slots);
    if (index >= 0 && index < slots.length) slots[index] = { type: "preview", item };
  }
  return slots;
}

// 跑完之后的本批结果:没有失败就返回 undefined(按 items 铺,行为和以前一样);
// 有失败时把失败的格子保留在原位,九宫格还是九宫格。
export function buildFinishedRunSlots(
  slotCount: number,
  results: readonly HistoryItem[],
  failures: RunSlotFailures | undefined | null,
): BatchGridSlot[] | undefined {
  const failed = runSlotFailureEntries(failures);
  if (failed.length === 0) return undefined;
  const indices = results.map((item) => item.previewSlotIndex);
  // 一路一格(普通批量)才按格子序号铺;循环出图的成品数多于格子数,
  // 那就按出图顺序排,失败的挂在最后。
  const oneJobPerSlot = results.length + failed.length <= slotCount
    && indices.every((index) => typeof index === "number" && index >= 0 && index < slotCount)
    && new Set(indices).size === indices.length
    && !failed.some((entry) => indices.includes(entry.index));
  if (!oneJobPerSlot) {
    return [
      ...results.map((item) => ({ type: "result", item }) satisfies BatchGridSlot),
      ...failed.map(failedSlot),
    ];
  }
  const slots: Array<BatchGridSlot | null> = Array.from({ length: slotCount }, () => null);
  for (const item of results) slots[item.previewSlotIndex as number] = { type: "result", item };
  for (const entry of failed) slots[entry.index] = failedSlot(entry);
  return slots.filter((slot): slot is BatchGridSlot => slot !== null);
}

// 画布网格的唯一真相:运行中 / 本批结果都从这里算,桌面端和安卓端共用。
export function deriveRunGrid(input: RunGridInput): RunGridView {
  const failed = runSlotFailureEntries(input.failures);
  const okCount = input.results.length;
  const failedCount = failed.length;
  const runningCount = input.runningJobs.length;
  const highest = highestSlotIndex({ results: input.results, previews: input.previews, failed });
  // runSlotCount 为 0 的旧状态(或切回正在跑的后台标签页)也不会把网格缩小。
  const slotCount = Math.max(input.runSlotCount, runningCount, highest + 1, 1);
  const totalCount = Math.max(input.jobsTotal, slotCount, okCount + failedCount + runningCount);
  if (input.isRunning) {
    return {
      showing: true,
      live: true,
      slots: buildLiveRunSlots(slotCount, input.results, input.previews, input.failures),
      slotCount,
      okCount,
      failedCount,
      runningCount,
      totalCount,
    };
  }
  const finishedCount = Math.max(input.runSlotCount, highest + 1, okCount + failedCount);
  return {
    showing: input.resultGridOpen && okCount + failedCount > 1,
    live: false,
    slots: buildFinishedRunSlots(finishedCount, input.results, input.failures),
    slotCount: finishedCount,
    okCount,
    failedCount,
    runningCount,
    totalCount,
  };
}

// 运行中网格的标题(旧版界面的文案)。
export function runGridTitle(view: RunGridView): string | undefined {
  if (!view.live) return undefined;
  const failed = view.failedCount > 0 ? ` · 失败 ${view.failedCount}` : "";
  return `当前并发预览 · ${view.runningCount} 路 · ${view.okCount}/${view.totalCount}${failed}`;
}

// 列数:1→1,2→2,3→3,4→2×2,5-6→3,7-9→3×3,再多就四列滚动。
export function runGridColumns(count: number): number {
  if (count <= 1) return 1;
  if (count === 2 || count === 4) return 2;
  if (count <= 9) return 3;
  return 4;
}
