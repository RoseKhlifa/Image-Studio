import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  Calendar, ChevronDown, Columns2, Ellipsis, FolderOpen, History, ImagePlus,
  LoaderCircle, Search, Trash2,
} from "lucide-react";
import { ContextMenu } from "../../../components/common/ContextMenu";
import { WbPromptGroupDialog } from "./WbPromptGroupDialog";
import { WbRawResponseDialog } from "./WbRawResponseDialog";
import {
  historyPromptGroupContains,
  type HistoryPromptEntry,
} from "../../../components/history/historyPromptGroups";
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
import { Flyout, MenuItem, MenuSeparator, Seg, useFlyout } from "./wbPrimitives";
import "./wb-history.css";

const MODE_OPTIONS: Array<{ value: ModeFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "generate", label: "文生图" },
  { value: "edit", label: "图生图" },
];

const DATE_OPTIONS: Array<{ value: DateFilter; label: string }> = [
  { value: "all", label: "全部时间" },
  { value: "today", label: "今天" },
  { value: "week", label: "最近 7 天" },
];

const DAY_MS = 24 * 3600 * 1000;
type DayBucket = "today" | "yesterday" | "week" | "older";
const DAY_ORDER: DayBucket[] = ["today", "yesterday", "week", "older"];
const DAY_NAMES: Record<DayBucket, string> = {
  today: "今天",
  yesterday: "昨天",
  week: "本周早些时候",
  older: "更早",
};

type HistoryDaySection = { key: DayBucket; name: string; count: number; entries: HistoryPromptEntry[] };

// Buckets entries by the day of their representative. The header count is
// images, so a same-prompt group counts for all of its items.
function groupEntriesByDay(entries: HistoryPromptEntry[]): HistoryDaySection[] {
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const today = dayStart.getTime();
  const yesterday = today - DAY_MS;
  const week = today - 6 * DAY_MS;
  const sections: Record<DayBucket, HistoryDaySection> = {
    today: { key: "today", name: DAY_NAMES.today, count: 0, entries: [] },
    yesterday: { key: "yesterday", name: DAY_NAMES.yesterday, count: 0, entries: [] },
    week: { key: "week", name: DAY_NAMES.week, count: 0, entries: [] },
    older: { key: "older", name: DAY_NAMES.older, count: 0, entries: [] },
  };
  for (const entry of entries) {
    const createdAt = entry.group.representative.createdAt;
    const bucket: DayBucket = createdAt >= today
      ? "today"
      : createdAt >= yesterday
        ? "yesterday"
        : createdAt >= week
          ? "week"
          : "older";
    sections[bucket].entries.push(entry);
    sections[bucket].count += entry.kind === "group" ? entry.group.items.length : 1;
  }
  return DAY_ORDER.map((key) => sections[key]).filter((section) => section.entries.length > 0);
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
    promptEntries, historyFiltersActive, resetFilters,
    selectCurrent, clearAllHistory, historyClearing,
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
        <div className="wb-filter-row">
          <Seg size="sm" fill value={modeF} options={MODE_OPTIONS} onChange={setModeF} ariaLabel="类型" />
          <button type="button" className="wb-combo" data-tip="时间范围" {...dateFlyout.anchorProps}>
            <Calendar className="wb-xs" />
            <span>{dateLabel}</span>
            <ChevronDown className="wb-xs" />
          </button>
          <Flyout anchorRef={dateFlyout.anchorRef} open={dateFlyout.open} onClose={dateFlyout.close} align="end" ariaLabel="时间范围">
            {DATE_OPTIONS.map((option) => (
              <MenuItem
                key={option.value}
                checked={dateF === option.value}
                onSelect={() => {
                  dateFlyout.close();
                  setDateF(option.value);
                }}
              >
                {option.label}
              </MenuItem>
            ))}
          </Flyout>
        </div>
      </div>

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
