import { Fragment, useCallback, useEffect, useMemo, useRef } from "react";
import {
  Calendar, Check, ChevronDown, Columns2, Ellipsis, FolderOpen, History, ImagePlus,
  LoaderCircle, Search, SquareCheck, Star, Trash2,
} from "lucide-react";
import { ContextMenu } from "../../../components/common/ContextMenu";
import { WbPromptGroupDialog } from "./WbPromptGroupDialog";
import { WbRawResponseDialog } from "./WbRawResponseDialog";
import {
  historyPromptGroupContains,
  type HistoryPromptEntry,
} from "../../../components/history/historyPromptGroups";
import { HISTORY_DATE_FILTER_OPTIONS, historyDateFilterRange } from "../../../components/history/historyFilters";
import {
  useHistoryBrowser,
  type DateFilter,
  type ModeFilter,
} from "../../../components/history/useHistoryBrowser";
import { openOutputLocationForPlatform } from "../../../platform/android/bridge";
import { OpenOutputDir } from "../../../platform/runtime/host";
import { useStudioStore } from "../../../state/studioStore";
import type { HistoryItem } from "../../../types/domain";
import { WbHistoryTile } from "./WbHistoryTile";
import { cx, Flyout, MenuItem, MenuSeparator, Seg, useFlyout } from "./wbPrimitives";
import "./wb-history.css";
import "./wb-history-star.css";

const MODE_OPTIONS: Array<{ value: ModeFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "generate", label: "文生图" },
  { value: "edit", label: "图生图" },
];

const DATE_OPTIONS = HISTORY_DATE_FILTER_OPTIONS;
// Separators in the range menu: 全部 | 今天、昨天 | 最近 N 天 | 今年.
const DATE_GROUP_STARTS = new Set<DateFilter>(["today", "week", "year"]);

type HistoryDaySection = { key: string; name: string; count: number; entries: HistoryPromptEntry[] };

// Buckets entries by when their representative was made: 今天, 昨天, 7 天内,
// 30 天内, then one section per calendar month (months of earlier years carry
// the year). The ranges are the same as the range menu's. The header count is
// images, so a same-prompt group counts for all of its items.
function groupEntriesByDay(entries: HistoryPromptEntry[]): HistoryDaySection[] {
  const now = Date.now();
  const thisYear = new Date(now).getFullYear();
  const recent: Array<{ key: string; name: string; start: number }> = [
    { key: "today", name: "今天", start: historyDateFilterRange("today", now).start ?? 0 },
    { key: "yesterday", name: "昨天", start: historyDateFilterRange("yesterday", now).start ?? 0 },
    { key: "week", name: "7 天内", start: historyDateFilterRange("week", now).start ?? 0 },
    { key: "month", name: "30 天内", start: historyDateFilterRange("month", now).start ?? 0 },
  ];
  const sections = new Map<string, HistoryDaySection & { order: number }>();
  for (const entry of entries) {
    const createdAt = entry.group.representative.createdAt;
    const index = recent.findIndex((bucket) => createdAt >= bucket.start);
    let key: string;
    let name: string;
    let order: number;
    if (index >= 0) {
      ({ key, name } = recent[index]);
      order = index;
    } else {
      const date = new Date(createdAt);
      const year = date.getFullYear();
      const month = date.getMonth() + 1;
      key = `m-${year}-${month}`;
      name = year === thisYear ? `${month} 月` : `${year} 年 ${month} 月`;
      // After the recent buckets, newer months first.
      order = 1_000_000 - (year * 12 + month);
    }
    let section = sections.get(key);
    if (!section) {
      section = { key, name, count: 0, entries: [], order };
      sections.set(key, section);
    }
    section.entries.push(entry);
    section.count += entry.kind === "group" ? entry.group.items.length : 1;
  }
  return [...sections.values()]
    .sort((a, b) => a.order - b.order)
    .map(({ order: _order, ...section }) => section);
}

// Right pane: search, mode and date filters, then day sections of square
// thumbnails. Everything comes from useHistoryBrowser, shared with the other
// platforms' history rails.
export function WbHistory() {
  const {
    history, historyHasMore, historyLoading, historyCountLabel,
    currentImageId, compareItemId,
    loadMoreHistory, reuseAsSource, setCompareB, openHistoryTimeline, pushToast,
    q, setQ, modeF, setModeF, dateF, setDateF,
    starredOnly, setStarredOnly, starredPartial,
    promptEntries, historyFiltersActive, resetFilters,
    selectCurrent, clearAllHistory, historyClearing, toggleHistoryStar,
    selecting, startSelecting, stopSelecting, selectedIDs, selectedCount,
    toggleSelected, selectAllVisible, clearSelection, allVisibleSelected,
    deleteSelected, deletingSelected,
    buildMenu, menu, openMenu, closeMenu, rawPath, closeRaw,
    activePromptGroup, openPromptGroup, closePromptGroup,
  } = useHistoryBrowser();
  const moreFlyout = useFlyout();
  const dateFlyout = useFlyout();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const autoLoadRef = useRef(false);

  const sections = useMemo(() => groupEntriesByDay(promptEntries), [promptEntries]);
  const hasEntries = promptEntries.length > 0;
  const dateLabel = DATE_OPTIONS.find((option) => option.value === dateF)?.label ?? DATE_OPTIONS[0].label;
  const nothingToClear = history.length === 0 && !historyHasMore;

  // Stable identities keep the memoized tiles from re-rendering on every
  // unrelated store update.
  const onSelect = useCallback((item: HistoryItem) => void selectCurrent(item), [selectCurrent]);
  const onReuse = useCallback((item: HistoryItem) => void reuseAsSource(item), [reuseAsSource]);
  const onToggleStar = useCallback((item: HistoryItem) => void toggleHistoryStar(item.id), [toggleHistoryStar]);

  // Page in older history when the list nears its end. loadMoreHistory dedupes
  // on its own; the ref only swallows a burst of observer callbacks, and the
  // scrollTop check keeps a freshly mounted pane from paging through
  // everything before the user has scrolled at all.
  useEffect(() => {
    if (!historyHasMore) return undefined;
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver((records) => {
      if (!records.some((record) => record.isIntersecting)) return;
      if (autoLoadRef.current || root.scrollTop <= 0) return;
      if (useStudioStore.getState().historyLoading) return;
      autoLoadRef.current = true;
      void loadMoreHistory().finally(() => {
        autoLoadRef.current = false;
      });
    }, { root, rootMargin: "240px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
    // hasEntries: the sentinel is remounted when the list comes back from an
    // empty filter result, so the observer has to follow the new node.
  }, [hasEntries, historyHasMore, loadMoreHistory]);

  return (
    // data-tip-edge: tile prompt cards open left of the whole pane (useWbTooltip).
    <aside className="wb-hist" aria-label="历史" data-tip-edge="">
      <div className="wb-pane-head">
        <h2>
          历史
          {nothingToClear ? null : <span className="wb-num">{historyCountLabel}</span>}
        </h2>
        <div className="wb-pane-acts">
          <button
            type="button"
            className="wb-icon-btn is-sm"
            aria-label="打开输出文件夹"
            data-tip="打开输出文件夹"
            onClick={() => openOutputLocationForPlatform(OpenOutputDir).catch((error) => pushToast(error?.message ?? "无法打开保存位置", "warn"))}
          >
            <FolderOpen className="wb-sm" />
          </button>
          <button type="button" className="wb-icon-btn is-sm" aria-label="更多" data-tip="更多" {...moreFlyout.anchorProps}>
            <Ellipsis className="wb-sm" />
          </button>
          <Flyout anchorRef={moreFlyout.anchorRef} open={moreFlyout.open} onClose={moreFlyout.close} align="end" ariaLabel="历史操作">
            <MenuItem
              icon={<History />}
              onSelect={() => {
                moreFlyout.close();
                openHistoryTimeline();
              }}
            >
              完整历史时间线
            </MenuItem>
            <MenuItem
              icon={<SquareCheck />}
              disabled={nothingToClear}
              onSelect={() => {
                moreFlyout.close();
                if (selecting) stopSelecting();
                else startSelecting();
              }}
            >
              {selecting ? "退出选择" : "选择…"}
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={<Trash2 />}
              danger
              disabled={historyClearing || nothingToClear}
              onSelect={() => {
                moreFlyout.close();
                void clearAllHistory();
              }}
            >
              删除全部历史…
            </MenuItem>
          </Flyout>
        </div>
      </div>

      <div className="wb-hist-tools">
        {/* 「只看星标」跟搜索框一行：筛选行只放得下类型和时间，再塞一个按钮三个类型就挤在一起了。 */}
        <div className="wb-hist-find">
          <label className="wb-search">
            <Search className="wb-sm" />
            <input
              className="wb-bare"
              type="search"
              placeholder="搜索提示词"
              aria-label="搜索提示词"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                if (q) event.stopPropagation();
                setQ("");
              }}
            />
          </label>
          <button
            type="button"
            className={cx("wb-icon-btn", starredOnly && "is-on")}
            aria-label="只看星标"
            aria-pressed={starredOnly ? "true" : "false"}
            data-tip="只看星标|加过星的记录"
            onClick={() => setStarredOnly(!starredOnly)}
          >
            <Star className="wb-sm" />
          </button>
        </div>
        <div className="wb-filter-row">
          <Seg size="sm" fill value={modeF} options={MODE_OPTIONS} onChange={setModeF} ariaLabel="类型" />
          <button type="button" className="wb-combo" data-tip="时间范围" {...dateFlyout.anchorProps}>
            <Calendar className="wb-xs" />
            <span>{dateLabel}</span>
            <ChevronDown className="wb-xs" />
          </button>
          <Flyout anchorRef={dateFlyout.anchorRef} open={dateFlyout.open} onClose={dateFlyout.close} align="end" ariaLabel="时间范围">
            {DATE_OPTIONS.map((option) => (
              <Fragment key={option.value}>
                {DATE_GROUP_STARTS.has(option.value) ? <MenuSeparator /> : null}
                <MenuItem
                  checked={dateF === option.value}
                  onSelect={() => {
                    dateFlyout.close();
                    setDateF(option.value);
                  }}
                >
                  {option.label}
                </MenuItem>
              </Fragment>
            ))}
          </Flyout>
        </div>
      </div>

      {selecting ? (
        <div className="wb-hist-pickbar">
          <span className="wb-grow">已选 {selectedCount} 张</span>
          <button
            type="button"
            className="wb-link"
            onClick={() => (allVisibleSelected ? clearSelection() : selectAllVisible())}
          >
            {allVisibleSelected ? "取消全选" : "全选"}
          </button>
          <button type="button" className="wb-link" onClick={stopSelecting}>退出</button>
        </div>
      ) : null}

      {starredOnly && starredPartial ? (
        <div className="wb-hist-note">只筛了已经加载出来的记录，更早的记录还没有加载。</div>
      ) : null}

      {compareItemId ? (
        <div className="wb-hist-cmp">
          <Columns2 className="wb-sm" />
          <span className="wb-grow">正在对比</span>
          <button type="button" className="wb-link" onClick={() => setCompareB(null)}>退出对比</button>
        </div>
      ) : null}

      <div className="wb-hist-scroll wb-scroll" ref={scrollRef}>
        {!hasEntries ? (
          historyFiltersActive ? (
            <div className="wb-hist-empty">
              <Search />
              <b>没有匹配的记录</b>
              <button type="button" className="wb-link" onClick={resetFilters}>清除筛选</button>
            </div>
          ) : (
            <div className="wb-hist-empty">
              <ImagePlus />
              <b>还没有作品</b>
              <span>生成的图片会按时间出现在这里</span>
            </div>
          )
        ) : (
          <>
            {sections.map((section) => (
              <section className="wb-hgroup" key={section.key}>
                <div className="wb-hgroup-h">
                  <span>{section.name}</span>
                  <span className="wb-num">{section.count} 张</span>
                </div>
                <div className="wb-hgrid">
                  {section.entries.map((entry) => (
                    <WbHistoryTile
                      key={entry.key}
                      entry={entry}
                      isCurrent={entry.kind === "group"
                        ? historyPromptGroupContains(entry.group, currentImageId)
                        : entry.item.id === currentImageId}
                      isCompare={entry.kind === "group"
                        ? historyPromptGroupContains(entry.group, compareItemId)
                        : entry.item.id === compareItemId}
                      onOpenGroup={openPromptGroup}
                      onOpenMenu={openMenu}
                      onReuse={onReuse}
                      onSelect={onSelect}
                      onToggleCompare={setCompareB}
                      onToggleStar={onToggleStar}
                      selecting={selecting}
                      picked={entry.kind === "group"
                        ? entry.group.items.every((member) => selectedIDs.has(member.id))
                        : selectedIDs.has(entry.item.id)}
                      onTogglePicked={toggleSelected}
                    />
                  ))}
                </div>
              </section>
            ))}
            {historyHasMore ? (
              <>
                <div ref={sentinelRef} className="wb-hist-sentinel" aria-hidden="true" />
                <div className="wb-hist-more">
                  <button type="button" className="wb-btn is-sm" disabled={historyLoading} onClick={() => void loadMoreHistory()}>
                    {historyLoading ? <LoaderCircle className="wb-sm wb-spin" /> : null}
                    加载更多
                  </button>
                </div>
              </>
            ) : null}
          </>
        )}
      </div>

      {selecting ? (
        <div className="wb-hist-pickacts">
          <span className="wb-grow wb-hint">点缩略图勾选</span>
          <button
            type="button"
            className="wb-btn-primary is-plain is-danger is-sm"
            disabled={selectedCount === 0 || deletingSelected}
            onClick={() => void deleteSelected()}
          >
            {deletingSelected ? <LoaderCircle className="wb-sm wb-spin" /> : <Trash2 className="wb-sm" />}
            删除所选（{selectedCount}）
          </button>
        </div>
      ) : null}

      {menu ? <ContextMenu x={menu.x} y={menu.y} items={buildMenu(menu.item)} onClose={closeMenu} /> : null}
      {rawPath ? <WbRawResponseDialog path={rawPath} onClose={closeRaw} /> : null}
      <WbPromptGroupDialog
        group={activePromptGroup}
        currentItemId={currentImageId}
        compareItemId={compareItemId}
        onClose={closePromptGroup}
        onSelect={onSelect}
        onReuse={onReuse}
        onToggleCompare={setCompareB}
        onOpenMenu={openMenu}
      />
    </aside>
  );
}
