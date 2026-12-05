import type { HistoryItem } from "../../types/domain";

export type RelativeHistoryDateFilter = "all" | "today" | "yesterday" | "week" | "month" | "quarter" | "year";
export type TimelineHistoryDateFilter = RelativeHistoryDateFilter | "pick";

// 时间筛选的选项和文案，各平台的下拉框共用。「最近 N 天」按自然日算：
// 最近 7 天 = 今天加前 6 天，和历史列表按天分组的口径一致。
export const HISTORY_DATE_FILTER_OPTIONS: ReadonlyArray<{ value: RelativeHistoryDateFilter; label: string }> = [
  { value: "all", label: "全部时间" },
  { value: "today", label: "今天" },
  { value: "yesterday", label: "昨天" },
  { value: "week", label: "最近 7 天" },
  { value: "month", label: "最近 30 天" },
  { value: "quarter", label: "最近 90 天" },
  { value: "year", label: "今年" },
];

const DAY_MS = 24 * 3600 * 1000;

function startOfDay(now: number, daysAgo = 0): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return date.getTime();
}

// 这个范围的起止时间（毫秒，左闭右开）。没有下界（全部时间）时 start 为 null。
export function historyDateFilterRange(
  filter: RelativeHistoryDateFilter,
  now = Date.now(),
): { start: number | null; end: number | null } {
  switch (filter) {
    case "today":
      return { start: startOfDay(now), end: null };
    case "yesterday":
      return { start: startOfDay(now, 1), end: startOfDay(now) };
    case "week":
      return { start: startOfDay(now, 6), end: null };
    case "month":
      return { start: startOfDay(now, 29), end: null };
    case "quarter":
      return { start: startOfDay(now, 89), end: null };
    case "year": {
      const date = new Date(now);
      return { start: new Date(date.getFullYear(), 0, 1).getTime(), end: null };
    }
    default:
      return { start: null, end: null };
  }
}

export function matchesHistorySearch(
  item: Pick<HistoryItem, "prompt" | "revisedPrompt">,
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const hay = `${item.prompt ?? ""} ${item.revisedPrompt ?? ""}`.toLowerCase();
  return hay.includes(needle);
}

export function isHistoryInDateFilter(
  createdAt: number,
  filter: TimelineHistoryDateFilter,
  pickedDate = "",
): boolean {
  if (filter === "all") return true;
  if (filter !== "pick") {
    const { start, end } = historyDateFilterRange(filter);
    return (start === null || createdAt >= start) && (end === null || createdAt < end);
  }
  if (!pickedDate) return true;
  const target = new Date(`${pickedDate}T00:00:00`);
  const start = target.getTime();
  const end = start + DAY_MS;
  return createdAt >= start && createdAt < end;
}

export function historyDayKey(createdAt: number): string {
  const d = new Date(createdAt);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
