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
import { buildHistoryPromptEntries, type HistoryPromptGroup } from "./historyPromptGroups";
import { useHistoryContextMenu } from "./useHistoryContextMenu";

export type ModeFilter = "all" | Mode;
export type DateFilter = RelativeHistoryDateFilter;

// Everything a history browser needs on any platform: search and filters, the
// grouped list, selection, clearing, the context menu and the group modal.
// Platform shells (Windows workbench, macOS/Android rails) only do layout.
export function useHistoryBrowser() {
  const {
    history, historyHasMore, historyLoading, loadMoreHistory,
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

  const filtered = useMemo(() => {
    return history.filter((h) => {
      if (modeF !== "all" && h.mode !== modeF) return false;
      if (!isHistoryInDateFilter(h.createdAt, dateF)) return false;
      return matchesHistorySearch(h, deferredQ);
    });
  }, [history, deferredQ, modeF, dateF]);
  const promptEntries = useMemo(() => buildHistoryPromptEntries(filtered), [filtered]);
  const historyFiltersActive = q.trim().length > 0 || modeF !== "all" || dateF !== "all";
  const historyCountLabel = historyHasMore ? `${history.length}+` : `${history.length}`;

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
      void loadMoreHistory();
    }
  }, [historyFiltersActive, historyHasMore, historyLoading, loadMoreHistory, pagedPastDateRange]);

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
    historyLoading,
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
