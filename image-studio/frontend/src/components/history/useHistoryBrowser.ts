import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useStudioStore } from "../../state/studioStore";
import { useStudioFields } from "../../state/useStudioFields";
import { requestUIConfirmResult } from "../../state/uiConfirm";
import { toPreviewOnlyHistoryItem } from "../../state/studioStore.runtime";
import { canMoveImagesToTrash } from "../../platform/runtime/host";
import { historyStorageCanFilterStarred, loadStarredHistory } from "../../lib/storage";
import { mergeHistoryItems } from "../../lib/history";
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

// 批量删除前问一句。「同时把原图移到回收站」默认不勾；宿主没有回收站（安卓、
// 浏览器）时连这一项都不显示。选中的里有加过星的，提一句：加星就是想留着的。
async function confirmHistoryDeletion(input: {
  count: number;
  fileCount: number;
  starred: number;
  canTrash: boolean;
}): Promise<{ ok: boolean; moveFilesToTrash: boolean }> {
  const offerTrash = input.canTrash && input.fileCount > 0;
  const starredNote = input.starred > 0 ? `其中 ${input.starred} 条加过星。` : "";
  const result = await requestUIConfirmResult({
    title: `删除选中的 ${input.count} 条记录?`,
    message: starredNote + (offerTrash
      ? "默认只删历史记录，图片文件留在原处。"
      : "只删历史记录，图片文件留在原处。"),
    confirmLabel: "删除",
    danger: true,
    checkbox: offerTrash
      ? {
        label: "同时把原图移到回收站",
        hint: `${input.fileCount} 张图，可以从回收站还原`,
      }
      : undefined,
  });
  return { ok: result.ok, moveFilesToTrash: offerTrash && result.checked };
}

function matchesHistoryFilters(
  item: HistoryItem,
  mode: ModeFilter,
  date: DateFilter,
  query: string,
  starredOnly: boolean,
): boolean {
  if (starredOnly && !item.starred) return false;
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
    clearHistory, deleteHistoryItem, deleteHistoryItems, toggleHistoryStar,
    reuseAsSource, regenerateFromHistory,
    applyHistoryParams, openResultDetail, openHistoryTimeline,
    setCompareB, setField, pushToast,
  } = useStudioFields([
    "history", "historyHasMore", "historyLoading", "loadMoreHistory",
    "clearHistory", "deleteHistoryItem", "deleteHistoryItems", "toggleHistoryStar",
    "reuseAsSource", "regenerateFromHistory",
    "applyHistoryParams", "openResultDetail", "openHistoryTimeline",
    "setCompareB", "setField", "pushToast",
  ]);
  const currentImageId = useStudioStore((state) => state.currentImage?.id ?? null);
  const compareItemId = useStudioStore((state) => state.compareB?.id ?? null);

  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [modeF, setModeF] = useState<ModeFilter>("all");
  const [dateF, setDateF] = useState<DateFilter>("all");
  const [starredOnly, setStarredOnly] = useState(false);
  const [historyClearing, setHistoryClearing] = useState(false);
  const [activePromptGroup, setActivePromptGroup] = useState<HistoryPromptGroup | null>(null);
  // 「只看星标」时从存储里捞回来的记录（可能有还没翻到的旧记录）。
  const [starredFromStorage, setStarredFromStorage] = useState<HistoryItem[] | null>(null);
  // 存储层筛不了星标（旧版 Android 壳）时提示用户只筛了已加载的。
  const [starredPartial, setStarredPartial] = useState(false);
  // 选择模式：缩略图上出现勾选框，底部可以批量删除。
  const [selecting, setSelecting] = useState(false);
  const [selectedIDs, setSelectedIDs] = useState<ReadonlySet<string>>(() => new Set());
  // Guards against fast clicking: every click bumps the epoch and a background
  // materialize only writes the canvas back when its epoch is still current.
  // Awaiting first would let a slow read overwrite a newer selection.
  const selectEpochRef = useRef(0);

  // 打开「只看星标」时问一次存储：加过星的记录很少，一次全拿回来就够。
  // 星标变动时重新拿，取消星标后列表要跟着变。
  const starredEpochRef = useRef(0);
  useEffect(() => {
    if (!starredOnly) {
      setStarredFromStorage(null);
      setStarredPartial(false);
      return;
    }
    const epoch = ++starredEpochRef.current;
    let alive = true;
    void (async () => {
      const [items, canFilter] = await Promise.all([
        loadStarredHistory(),
        historyStorageCanFilterStarred(),
      ]);
      if (!alive || starredEpochRef.current !== epoch) return;
      setStarredFromStorage(items);
      setStarredPartial(!canFilter || items === null);
    })();
    return () => {
      alive = false;
    };
    // history 变了也重新查：加星 / 取消星标都会改它。
  }, [starredOnly, history]);

  // 「只看星标」时把存储里的记录并进来，这样还没翻到的旧记录也看得到。
  const pool = useMemo(() => {
    if (!starredOnly || !starredFromStorage) return history;
    return mergeHistoryItems([...history, ...starredFromStorage]);
  }, [history, starredOnly, starredFromStorage]);

  const filtered = useMemo(
    () => pool.filter((h) => matchesHistoryFilters(h, modeF, dateF, deferredQ, starredOnly)),
    [pool, deferredQ, modeF, dateF, starredOnly],
  );
  const promptEntries = useMemo(() => buildHistoryPromptEntries(filtered), [filtered]);
  const historyFiltersActive = q.trim().length > 0 || modeF !== "all" || dateF !== "all" || starredOnly;
  const historyCountLabel = historyHasMore ? `${history.length}+` : `${history.length}`;

  // 「加载更多」and scrolling to the end page in until the list shows
  // HISTORY_ENTRIES_PER_LOAD more entries: same-prompt records share one
  // entry, so a single page can add one entry or none.
  const filtersRef = useRef({ modeF, dateF, q: deferredQ, starredOnly });
  filtersRef.current = { modeF, dateF, q: deferredQ, starredOnly };
  const entriesLoadRef = useRef<Promise<void> | null>(null);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const loadMoreHistory = useCallback((): Promise<void> => {
    if (entriesLoadRef.current) return entriesLoadRef.current;
    setEntriesLoading(true);
    const load = loadMoreHistoryEntries({
      loadPage: loadNextHistoryPage,
      readState: () => {
        const state = useStudioStore.getState();
        const { modeF: mode, dateF: date, q: query, starredOnly: starred } = filtersRef.current;
        const shown = state.history.filter((item) => matchesHistoryFilters(item, mode, date, query, starred));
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
  // 只开了「只看星标」而且存储自己筛得了：星标记录已经全拿回来了，不用再翻页。
  const starredCoversEverything = starredOnly && !starredPartial
    && q.trim().length === 0 && modeF === "all" && dateF === "all";
  useEffect(() => {
    if (!historyHasMore || historyLoading || pagedPastDateRange || starredCoversEverything) return;
    if (historyFiltersActive) {
      void loadNextHistoryPage();
    }
  }, [historyFiltersActive, historyHasMore, historyLoading, loadNextHistoryPage, pagedPastDateRange, starredCoversEverything]);

  const resetFilters = useCallback(() => {
    setQ("");
    setModeF("all");
    setDateF("all");
    setStarredOnly(false);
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
    onToggleStar: (item) => void toggleHistoryStar(item.id),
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

  // --- 选择模式和批量删除 ---------------------------------------------------

  // 当前筛选结果里的全部记录 id（同提示词成组的也要全算上）。
  const visibleIDs = useMemo(() => filtered.map((item) => item.id), [filtered]);

  const startSelecting = useCallback(() => {
    setSelecting(true);
    setSelectedIDs(new Set());
  }, []);
  const stopSelecting = useCallback(() => {
    setSelecting(false);
    setSelectedIDs(new Set());
  }, []);
  // 一次勾 / 取消一组 id：叠成一摞的卡代表组里每一张。都勾着就全取消，否则全勾上。
  const toggleSelected = useCallback((ids: readonly string[]) => {
    setSelectedIDs((previous) => {
      const next = new Set(previous);
      const allPicked = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allPicked) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }, []);
  const selectAllVisible = useCallback(() => {
    setSelectedIDs(new Set(visibleIDs));
  }, [visibleIDs]);
  const clearSelection = useCallback(() => setSelectedIDs(new Set()), []);
  // 选中的记录都在当前筛选结果里时算「全选」。
  const allVisibleSelected = visibleIDs.length > 0 && visibleIDs.every((id) => selectedIDs.has(id));

  const [deletingSelected, setDeletingSelected] = useState(false);
  const deleteSelected = useCallback(async () => {
    if (deletingSelected) return;
    const ids = Array.from(selectedIDs);
    if (ids.length === 0) return;
    // 有图片文件的才值得问「要不要连原图一起扔回收站」。
    const picked = filtered.filter((item) => selectedIDs.has(item.id));
    const withFiles = picked.filter(
      (item) => !!item.savedPath && !item.savedPath.startsWith("memory://"),
    ).length;
    const confirmed = await confirmHistoryDeletion({
      count: ids.length,
      fileCount: withFiles,
      starred: picked.filter((item) => item.starred).length,
      canTrash: canMoveImagesToTrash(),
    });
    if (!confirmed.ok) return;
    setDeletingSelected(true);
    try {
      const outcome = await deleteHistoryItems(ids, { moveFilesToTrash: confirmed.moveFilesToTrash });
      setActivePromptGroup(null);
      stopSelecting();
      const parts = [`已删除 ${outcome.removed} 条记录`];
      if (confirmed.moveFilesToTrash) parts.push(`${outcome.trashed} 张原图移到回收站`);
      pushToast(parts.join("，"), "success");
      for (const failure of outcome.trashFailures.slice(0, 5)) {
        pushToast(`原图没能移到回收站 — ${failure}`, "warn", 8000);
      }
      if (outcome.trashFailures.length > 5) {
        pushToast(`还有 ${outcome.trashFailures.length - 5} 张原图没能移到回收站`, "warn", 8000);
      }
    } catch (error) {
      pushToast(`批量删除失败:${error instanceof Error ? error.message : String(error)}`, "error", 5000);
    } finally {
      setDeletingSelected(false);
    }
  }, [deleteHistoryItems, deletingSelected, filtered, pushToast, selectedIDs, stopSelecting]);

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
    starredOnly,
    setStarredOnly,
    // 存储层筛不了星标，列表里只有已加载的那些。
    starredPartial,
    filtered,
    promptEntries,
    historyFiltersActive,
    resetFilters,
    // actions
    selectCurrent,
    clearAllHistory,
    historyClearing,
    toggleHistoryStar,
    // 选择模式和批量删除
    selecting,
    startSelecting,
    stopSelecting,
    selectedIDs,
    selectedCount: selectedIDs.size,
    toggleSelected,
    selectAllVisible,
    clearSelection,
    allVisibleSelected,
    deleteSelected,
    deletingSelected,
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
