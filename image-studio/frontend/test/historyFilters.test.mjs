import assert from "node:assert/strict";
import test from "node:test";

const filters = await import("../src/components/history/historyFilters.ts");

const DAY_MS = 24 * 3600 * 1000;

function localMidnight(year, month, day) {
  return new Date(year, month - 1, day).getTime();
}

test("date ranges count whole calendar days back from today", () => {
  const now = new Date(2026, 11, 5, 15, 30).getTime();
  assert.deepEqual(filters.historyDateFilterRange("today", now), { start: localMidnight(2026, 12, 5), end: null });
  assert.deepEqual(filters.historyDateFilterRange("yesterday", now), {
    start: localMidnight(2026, 12, 4),
    end: localMidnight(2026, 12, 5),
  });
  assert.equal(filters.historyDateFilterRange("week", now).start, localMidnight(2026, 11, 29));
  assert.equal(filters.historyDateFilterRange("month", now).start, localMidnight(2026, 11, 6));
  assert.equal(filters.historyDateFilterRange("quarter", now).start, localMidnight(2026, 9, 7));
  assert.equal(filters.historyDateFilterRange("year", now).start, localMidnight(2026, 1, 1));
  assert.deepEqual(filters.historyDateFilterRange("all", now), { start: null, end: null });
});

test("yesterday excludes today and the day before yesterday", () => {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const today = todayStart.getTime();
  assert.equal(filters.isHistoryInDateFilter(today + 60_000, "yesterday"), false);
  assert.equal(filters.isHistoryInDateFilter(today - 60_000, "yesterday"), true);
  assert.equal(filters.isHistoryInDateFilter(today - DAY_MS - 3 * 3600 * 1000, "yesterday"), false);
});

test("rolling ranges include today and stop at their first day", () => {
  const now = Date.now();
  assert.equal(filters.isHistoryInDateFilter(now - 1000, "week"), true);
  assert.equal(filters.isHistoryInDateFilter(now - 8 * DAY_MS, "week"), false);
  assert.equal(filters.isHistoryInDateFilter(now - 8 * DAY_MS, "month"), true);
  assert.equal(filters.isHistoryInDateFilter(now - 40 * DAY_MS, "month"), false);
  assert.equal(filters.isHistoryInDateFilter(now - 40 * DAY_MS, "quarter"), true);
  assert.equal(filters.isHistoryInDateFilter(now - 400 * DAY_MS, "quarter"), false);
  assert.equal(filters.isHistoryInDateFilter(now - 400 * DAY_MS, "all"), true);
});

test("every menu option has a label and a matching range", () => {
  const values = filters.HISTORY_DATE_FILTER_OPTIONS.map((option) => option.value);
  assert.deepEqual(values, ["all", "today", "yesterday", "week", "month", "quarter", "year"]);
  for (const option of filters.HISTORY_DATE_FILTER_OPTIONS) {
    assert.ok(option.label.length > 0);
    const range = filters.historyDateFilterRange(option.value);
    assert.equal(range.start === null, option.value === "all");
  }
});

test("a picked date matches only that calendar day", () => {
  const start = localMidnight(2026, 3, 14);
  assert.equal(filters.isHistoryInDateFilter(start + 1000, "pick", "2026-03-14"), true);
  assert.equal(filters.isHistoryInDateFilter(start - 1000, "pick", "2026-03-14"), false);
  assert.equal(filters.isHistoryInDateFilter(start + DAY_MS, "pick", "2026-03-14"), false);
  assert.equal(filters.isHistoryInDateFilter(start - 5 * DAY_MS, "pick", ""), true);
});
