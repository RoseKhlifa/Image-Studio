import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useStudioStore } from "../../state/studioStore";
import { useStudioFields } from "../../state/useStudioFields";
import { toPreviewOnlyHistoryItem } from "../../state/studioStore.runtime";
import type { HistoryItem, Mode } from "../../types/domain";
import {
  historyDateFilterRange,
  isHistoryInDateFilter,
  matchesHistorySearch,
  type RelativeHistoryDateFilter,
} from "./historyFilters";
import { buildHistoryPromptEntries, buildHistoryPromptGroups, type HistoryPromptGroup } from "./historyPromptGroups";
import { HISTORY_ENTRIES_PER_LOAD, loadMoreHistoryEntries } from "./historyPaging";
import { useHistoryContextMenu } from "./useHistoryContextMenu";

export type ModeFilter = "all" | Mode;
export type DateFilter = RelativeHistoryDateFilter;

function matchesHistoryFilters(item: HistoryItem, mode: ModeFilter, date: DateFilter, query: string): boolean {
  if (mode !== "all" && item.mode !== mode) return false;
  if (!isHistoryInDateFilter(item.createdAt, date)) return false;
  return matchesHistorySearch(item, query);
}

// Everything a history browser needs on any platform: search and filters, the
// grouped list, selection, clearing, the context menu and the group modal.
// Platform shells (Windows workbench, macOS/Android rails) only do layout.
export function useHistoryBrowser() {
  const {
    history, historyHasMore, historyLoading, loadMoreHistory: loadNextHistoryPage,
    clearHistory, deleteHistoryItem, reuseAsSource, regenerateFromHistory,
    applyHistoryParams, openResultDetail, openHistoryTimeline,
    setCompareB, setField, pushToast,
  } = useStudioFields([
    "history", "historyHasMore", "historyLoading", "loadMoreHistory",
    "clearHistory", "deleteHistoryItem", "reuseAsSource", "regenerateFromHistory",
    "applyHistoryParams", "openResultDetail", "openHistoryTimeline",
    "setCompareB", "setField", "pushToast",
  ]);
  const currentImageId = useStudioStore((state) => state.currentImage?.id ?? null);
  const compareItemId = useStudioStore((state) => state.compareB?.id ?? null);

  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [modeF, setModeF] = useState<ModeFilter>("all");
  const [dateF, setDateF] = useState<DateFilter>("all");
  const [historyClearing, setHistoryClearing] = useState(false);
  const [activePromptGroup, setActivePromptGroup] = useState<HistoryPromptGroup | null>(null);
  // Guards against fast clicking: every click bumps the epoch and a background
  // materialize only writes the canvas back when its epoch is still current.
  // Awaiting first would let a slow read overwrite a newer selection.
  const selectEpochRef = useRef(0);

  const filtered = useMemo(
    () => history.filter((h) => matchesHistoryFilters(h, modeF, dateF, deferredQ)),
    [history, deferredQ, modeF, dateF],
  );
  const promptEntries = useMemo(() => buildHistoryPromptEntries(filtered), [filtered]);
  const historyFiltersActive = q.trim().length > 0 || modeF !== "all" || dateF !== "all";
  const historyCountLabel = historyHasMore ? `${history.length}+` : `${history.length}`;

  // 「加载更多」and scrolling to the end page in until the list shows
  // HISTORY_ENTRIES_PER_LOAD more entries: same-prompt records share one
  // entry, so a single page can add one entry or none.
  const filtersRef = useRef({ modeF, dateF, q: deferredQ });
  filtersRef.current = { modeF, dateF, q: deferredQ };
  const entriesLoadRef = useRef<Promise<void> | null>(null);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const loadMoreHistory = useCallback((): Promise<void> => {
    if (entriesLoadRef.current) return entriesLoadRef.current;
    setEntriesLoading(true);
    const load = loadMoreHistoryEntries({
      loadPage: loadNextHistoryPage,
      readState: () => {
        const state = useStudioStore.getState();
        const { modeF: mode, dateF: date, q: query } = filtersRef.current;
        const shown = state.history.filter((item) => matchesHistoryFilters(item, mode, date, query));
        return {
          recordCount: state.history.length,
          hasMore: state.historyHasMore,
          entryCount: buildHistoryPromptGroups(shown).length,
        };
      },
    }).then(
      () => undefined,
      (error) => {
        if (typeof console !== "undefined") console.warn("load more history failed", error);
      },
    ).finally(() => {
      entriesLoadRef.current = null;
      setEntriesLoading(false);
    });
    entriesLoadRef.current = load;
    return load;
  }, [loadNextHistoryPage]);

  // The first pages can collapse into a handful of entries, so fill the list
  // once when it opens short. Further pages wait for scrolling or the button.
  const filledRef = useRef(false);
  const listShort = !historyFiltersActive && promptEntries.length < HISTORY_ENTRIES_PER_LOAD;
  useEffect(() => {
    if (filledRef.current || !listShort || !historyHasMore || historyLoading) return;
    filledRef.current = true;
    void loadMoreHistory();
  }, [historyHasMore, historyLoading, listShort, loadMoreHistory]);

  // Filtering only sees loaded pages, so keep paging in while filters are on.
  // Pages arrive newest first: once the oldest loaded item is older than the
  // date range's start, later pages cannot match and paging stops there.
  const oldestLoadedAt = useMemo(
    () => history.reduce((oldest, item) => Math.min(oldest, item.createdAt), Infinity),
    [history],
  );
  const dateRangeStart = historyDateFilterRange(dateF).start;
  const pagedPastDateRange = dateRangeStart !== null && oldestLoadedAt < dateRangeStart;
  useEffect(() => {
    if (!historyHasMore || historyLoading || pagedPastDateRange) return;
    if (historyFiltersActive) {
      void loadNextHistoryPage();
    }
  }, [historyFiltersActive, historyHasMore, historyLoading, loadNextHistoryPage, pagedPastDateRange]);

  const resetFilters = useCallback(() => {
    setQ("");
    setModeF("all");
    setDateF("all");
  }, []);

  const clearAllHistory = useCallback(async () => {
    if (historyClearing) return;
    if (history.length === 0 && !historyHasMore) {
      pushToast("当前没有可删除的历史", "info");
      return;
    }
    if (!window.confirm("确定删除全部历史记录吗?\n\n此操作会清空本地数据库中的所有历史，且无法撤销。")) return;
    setHistoryClearing(true);
    try {
      const removed = await clearHistory();
      setActivePromptGroup(null);
      pushToast(removed > 0 ? `已删除全部 ${removed} 条历史` : "已清空全部历史", "success");
    } catch (error) {
      pushToast(`清空历史失败:${error instanceof Error ? error.message : String(error)}`, "error", 5000);
    } finally {
      setHistoryClearing(false);
    }
  }, [clearHistory, history.length, historyClearing, historyHasMore, pushToast]);

  const selectCurrent = useCallback(async (h: HistoryItem) => {
    const myEpoch = ++selectEpochRef.current;
    // Picking from the history list is an explicit single-image choice, so the
    // batch result grid has to close. Otherwise the grid keeps covering the
    // canvas and clicks here only move its highlight, which looks stuck on the
    // first image. The toolbar can reopen it via openResultGrid.
    if (useStudioStore.getState().resultGridOpen) {
      useStudioStore.getState().closeResultGrid();
    }
    const previewItem = toPreviewOnlyHistoryItem(h);
    setField("currentImage", previewItem);
    try {
      const full = await useStudioStore.getState().materializeCurrentImage?.(h);
      if (selectEpochRef.current === myEpoch && full && useStudioStore.getState().currentImage?.id === h.id) {
        setField("currentImage", full.previewOnly ? toPreviewOnlyHistoryItem(full) : full);
      }
    } catch {
      // Unreadable: keep what is on the canvas, the user can click again.
    }
  }, [setField]);

  const contextMenu = useHistoryContextMenu({
    currentImageId,
    compareItemId,
    onOpenDetail: openResultDetail,
    onApplyParams: applyHistoryParams,
    onRegenerate: (item) => void regenerateFromHistory(item),
    onReuseAsSource: (item) => void reuseAsSource(item),
    onToggleCompare: (item) => setCompareB(compareItemId === item.id ? null : item),
    onDelete: (item) => {
      if (window.confirm(`确定删除此历史项?\n\n${item.prompt?.slice(0, 60) || "(无 prompt)"}`)) {
        deleteHistoryItem(item.id);
      }
    },
    pushToast,
  });

  // openMenu identity has to stay stable so memoized tiles are not re-rendered
  // on every store update; buildMenu stays fresh because it runs while
  // rendering the menu itself.
  const openMenuRef = useRef(contextMenu.openMenu);
  openMenuRef.current = contextMenu.openMenu;
  const openMenu = useCallback((item: HistoryItem, x: number, y: number) => {
    openMenuRef.current(item, x, y);
  }, []);

  const openPromptGroup = useCallback((group: HistoryPromptGroup) => setActivePromptGroup(group), []);
  const closePromptGroup = useCallback(() => setActivePromptGroup(null), []);

  return {
    // store slices every history view reads
    history,
    historyHasMore,
    // Stays on for the whole multi-page load, not just the current page.
    historyLoading: historyLoading || entriesLoading,
    historyCountLabel,
    currentImageId,
    compareItemId,
    loadMoreHistory,
    deleteHistoryItem,
    reuseAsSource,
    regenerateFromHistory,
    openHistoryTimeline,
    setCompareB,
    pushToast,
    // search and filters
    q,
    setQ,
    modeF,
    setModeF,
    dateF,
    setDateF,
    filtered,
    promptEntries,
    historyFiltersActive,
    resetFilters,
    // actions
    selectCurrent,
    clearAllHistory,
    historyClearing,
    // context menu and raw response viewer
    buildMenu: contextMenu.buildMenu,
    menu: contextMenu.menu,
    openMenu,
    closeMenu: contextMenu.closeMenu,
    rawPath: contextMenu.rawPath,
    closeRaw: contextMenu.closeRaw,
    // same-prompt group modal
    activePromptGroup,
    openPromptGroup,
    closePromptGroup,
  };
}
