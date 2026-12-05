import { Fragment, memo, useCallback, useEffect, useMemo, useState } from "react";
import type React from "react";
import {
  Calendar, CalendarDays, ChevronDown, ChevronRight, Clock3, Columns2, Ellipsis,
  History, Image as ImageIcon, ImagePlus, Layers, LoaderCircle, Search, Trash2,
} from "lucide-react";
import { ContextMenu } from "../../../components/common/ContextMenu";
import { useNativeFileDrag } from "../../../components/common/useNativeFileDrag";
import {
  HISTORY_DATE_FILTER_OPTIONS,
  historyDayKey,
  isHistoryInDateFilter,
} from "../../../components/history/historyFilters";
import { qualityLabel, sizeLabel } from "../../../components/history/historyLabels";
import {
  buildHistoryPromptEntries,
  historyPromptGroupContains,
  historyPromptGroupLabel,
  type HistoryPromptEntry,
} from "../../../components/history/historyPromptGroups";
import {
  useHistoryBrowser,
  type DateFilter,
  type ModeFilter,
} from "../../../components/history/useHistoryBrowser";
import {
  buildHistoryItemDragExport,
  shouldUseNativeFileDrag,
  writeHistoryItemFileDragData,
} from "../../../lib/dragExport";
import { historyPreviewSrc, useBlobURL, useImageLoadState } from "../../../lib/images";
import { usePlatform } from "../../../platform/context";
import { useStudioStore } from "../../../state/studioStore";
import type { HistoryItem } from "../../../types/domain";
import { wbConfirm } from "./WbConfirm";
import { WbDialog } from "./WbDialog";
import { WbHistoryThumb } from "./WbHistoryThumb";
import { WbRawResponseDialog } from "./WbRawResponseDialog";
import { cx, Flyout, MenuItem, MenuSeparator, Seg, useFlyout } from "./wbPrimitives";
import "./wb-history-dialogs.css";

// 「指定日期」在共用的 useHistoryBrowser 里没有对应项（它只有相对时间），
// 所以选到它时把 hook 的时间筛选置回「全部」，日期自己在这里过滤。
type DateChoice = DateFilter | "pick";

const MODE_OPTIONS: Array<{ value: ModeFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "generate", label: "文生图" },
  { value: "edit", label: "图生图" },
];

const DATE_OPTIONS: Array<{ value: DateChoice; label: string }> = [
  ...HISTORY_DATE_FILTER_OPTIONS,
  { value: "pick", label: "指定日期" },
];
// Separators in the range menu: 全部 | 今天、昨天 | 最近 N 天 | 今年 | 指定日期.
const DATE_GROUP_STARTS = new Set<DateChoice>(["today", "week", "year", "pick"]);

const DAY_MS = 24 * 3600 * 1000;
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

type DaySection = { key: string; label: string; count: number; entries: HistoryPromptEntry[] };

// 按天分段。段里的条数按图片算，所以同提示词的一组算它全部的张数，
// 和右边历史栏的小标题一致。
function groupEntriesByDay(entries: HistoryPromptEntry[]): DaySection[] {
  const sections: DaySection[] = [];
  const index = new Map<string, DaySection>();
  for (const entry of entries) {
    const createdAt = entry.group.representative.createdAt;
    const key = historyDayKey(createdAt);
    let section = index.get(key);
    if (!section) {
      section = { key, label: dayLabel(createdAt), count: 0, entries: [] };
      index.set(key, section);
      sections.push(section);
    }
    section.entries.push(entry);
    section.count += entry.kind === "group" ? entry.group.items.length : 1;
  }
  return sections;
}

function dayLabel(createdAt: number): string {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (createdAt >= today) return "今天";
  if (createdAt >= today - DAY_MS) return "昨天";
  const date = new Date(createdAt);
  const day = `${date.getMonth() + 1}月${date.getDate()}日`;
  const head = date.getFullYear() === now.getFullYear() ? day : `${date.getFullYear()}年${day}`;
  return `${head} ${WEEKDAYS[date.getDay()]}`;
}

function clockLabel(createdAt: number): string {
  return new Date(createdAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
}

// 完整历史：搜索 + 类型 + 时间筛选，下面是按天分段的大行列表，一行一条记录
// （同提示词的多张收成一组，可以就地展开）。滚到底或按「加载更多」继续翻页。
export function WbHistoryTimelineDialog() {
  const {
    historyCountLabel, historyHasMore, historyLoading, loadMoreHistory,
    currentImageId, compareItemId,
    deleteHistoryItem, reuseAsSource, setCompareB, selectCurrent, pushToast,
    q, setQ, modeF, setModeF, setDateF,
    filtered, promptEntries, historyFiltersActive, resetFilters,
    buildMenu, menu, openMenu, closeMenu, rawPath, closeRaw,
  } = useHistoryBrowser();
  const close = useStudioStore((state) => state.closeHistoryTimeline);
  const dateFlyout = useFlyout();
  const [dateChoice, setDateChoice] = useState<DateChoice>("all");
  const [pickedDate, setPickedDate] = useState("");
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set<string>());

  const entries = useMemo(() => {
    if (!pickedDate) return promptEntries;
    return buildHistoryPromptEntries(
      filtered.filter((item) => isHistoryInDateFilter(item.createdAt, "pick", pickedDate)),
    );
  }, [filtered, pickedDate, promptEntries]);
  const sections = useMemo(() => groupEntriesByDay(entries), [entries]);
  const shownCount = useMemo(() => sections.reduce((total, section) => total + section.count, 0), [sections]);
  const filtersActive = historyFiltersActive || !!pickedDate;
  const dateLabel = DATE_OPTIONS.find((option) => option.value === dateChoice)?.label ?? DATE_OPTIONS[0].label;

  // 筛选只看已经加载进来的那几页，所以挑了具体日期也要继续往下翻。
  // （搜索和相对时间由 useHistoryBrowser 自己负责。）
  useEffect(() => {
    if (!pickedDate || !historyHasMore || historyLoading) return;
    void loadMoreHistory();
  }, [historyHasMore, historyLoading, loadMoreHistory, pickedDate]);

  const onSelect = useCallback((item: HistoryItem) => {
    void selectCurrent(item);
    // 选了就把画布换成这张，弹窗让位。
    close();
  }, [close, selectCurrent]);

  const onReuse = useCallback((item: HistoryItem) => void reuseAsSource(item), [reuseAsSource]);

  const onDelete = useCallback((item: HistoryItem) => {
    void (async () => {
      const ok = await wbConfirm({
        title: "删除这条历史",
        message: `${item.prompt.trim().slice(0, 120) || "(无 prompt)"}\n\n删除后不能恢复。`,
        confirmLabel: "删除",
        danger: true,
      });
      if (!ok) return;
      deleteHistoryItem(item.id).catch((error: unknown) => {
        pushToast(`删除失败:${error instanceof Error ? error.message : String(error)}`, "error");
      });
    })();
  }, [deleteHistoryItem, pushToast]);

  const onToggleExpanded = useCallback((key: string) => {
    setExpandedKeys((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  function chooseDate(choice: DateChoice) {
    dateFlyout.close();
    setDateChoice(choice);
    setDateF(choice === "pick" ? "all" : choice);
    if (choice !== "pick") setPickedDate("");
  }

  function clearFilters() {
    resetFilters();
    setDateChoice("all");
    setPickedDate("");
  }

  function onListScroll(event: React.UIEvent<HTMLDivElement>) {
    if (!historyHasMore || historyLoading) return;
    const node = event.currentTarget;
    if (node.scrollHeight - node.scrollTop - node.clientHeight < 280) void loadMoreHistory();
  }

  return (
    <WbDialog
      open
      onClose={close}
      title="完整历史"
      subtitle="所有生成记录按天排列，同一条提示词的多张会收成一组。"
      icon={<History />}
      width={920}
      height={660}
      surface="window"
      bodyClassName="wb-htl-body"
      footerStart={(
        <span>
          {filtersActive ? `筛选出 ${shownCount} 张 · 已加载 ${historyCountLabel} 张` : `已加载 ${historyCountLabel} 张`}
        </span>
      )}
      footer={<button type="button" className="wb-btn" onClick={close}>关闭</button>}
    >
      <div className="wb-htl-tools">
        <label className="wb-htl-search">
          <Search className="wb-sm" />
          <input
            className="wb-bare"
            type="search"
            placeholder="搜索提示词或优化后的提示词"
            aria-label="搜索历史"
            value={q}
            data-autofocus=""
            onChange={(event) => setQ(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              // 框里有字时 Esc 只清空，不关弹窗。
              if (q) event.stopPropagation();
              setQ("");
            }}
          />
        </label>
        <Seg size="sm" value={modeF} options={MODE_OPTIONS} onChange={setModeF} ariaLabel="类型" />
        <button type="button" className="wb-combo" data-tip="时间范围" {...dateFlyout.anchorProps}>
          <Calendar className="wb-xs" />
          <span>{dateLabel}</span>
          <ChevronDown className="wb-xs" />
        </button>
        <Flyout anchorRef={dateFlyout.anchorRef} open={dateFlyout.open} onClose={dateFlyout.close} align="end" ariaLabel="时间范围">
          {DATE_OPTIONS.map((option) => (
            <Fragment key={option.value}>
              {DATE_GROUP_STARTS.has(option.value) ? <MenuSeparator /> : null}
              <MenuItem checked={dateChoice === option.value} onSelect={() => chooseDate(option.value)}>
                {option.label}
              </MenuItem>
            </Fragment>
          ))}
        </Flyout>
        {dateChoice === "pick" ? (
          <input
            className="wb-input wb-htl-date"
            type="date"
            aria-label="指定日期"
            value={pickedDate}
            onChange={(event) => setPickedDate(event.target.value)}
          />
        ) : null}
      </div>

      <div className="wb-htl-list wb-scroll" onScroll={onListScroll}>
        {sections.length === 0 ? (
          filtersActive ? (
            <div className="wb-htl-empty">
              <Search />
              <b>没有匹配的历史</b>
              <button type="button" className="wb-link" onClick={clearFilters}>清除筛选</button>
            </div>
          ) : (
            <div className="wb-htl-empty">
              <ImagePlus />
              <b>还没有历史记录</b>
              <span>生成的图片会按时间出现在这里</span>
            </div>
          )
        ) : (
          sections.map((section) => (
            <section key={section.key}>
              <div className="wb-htl-day-h">
                <CalendarDays className="wb-sm" />
                <span>{section.label}</span>
                <span className="wb-num">{section.count} 张</span>
              </div>
              <div className="wb-htl-rows">
                {section.entries.map((entry) => (
                  <TimelineRow
                    key={entry.key}
                    entry={entry}
                    expanded={expandedKeys.has(entry.key)}
                    compareItemId={compareItemId}
                    currentItemId={currentImageId}
                    onDelete={onDelete}
                    onOpenMenu={openMenu}
                    onReuse={onReuse}
                    onSelect={onSelect}
                    onToggleCompare={setCompareB}
                    onToggleExpanded={onToggleExpanded}
                  />
                ))}
              </div>
            </section>
          ))
        )}
        {historyLoading ? (
          <div className="wb-htl-load">
            <LoaderCircle className="wb-sm wb-spin" />
            正在加载更多历史
          </div>
        ) : null}
        {historyHasMore && !historyLoading ? (
          <div className="wb-htl-more">
            <button type="button" className="wb-btn is-sm" onClick={() => void loadMoreHistory()}>加载更多</button>
          </div>
        ) : null}
      </div>

      {menu ? <ContextMenu x={menu.x} y={menu.y} items={buildMenu(menu.item)} onClose={closeMenu} /> : null}
      {rawPath ? <WbRawResponseDialog path={rawPath} onClose={closeRaw} /> : null}
    </WbDialog>
  );
}

type TimelineRowProps = {
  compareItemId: string | null;
  currentItemId: string | null;
  entry: HistoryPromptEntry;
  expanded: boolean;
  onDelete: (item: HistoryItem) => void;
  onOpenMenu: (item: HistoryItem, x: number, y: number) => void;
  onReuse: (item: HistoryItem) => void;
  onSelect: (item: HistoryItem) => void;
  onToggleCompare: (item: HistoryItem | null) => void;
  onToggleExpanded: (key: string) => void;
};

// 一行历史：缩略图 + 时间/参数/提示词 + 悬停才出现的操作条。同提示词的一组
// 用代表图（最新那张）打头，展开后在下面铺出这组的全部缩略图。
// 列表可能有几百行，所有回调在上面都是稳定的，所以这里可以 memo。
const TimelineRow = memo(function TimelineRow({
  compareItemId,
  currentItemId,
  entry,
  expanded,
  onDelete,
  onOpenMenu,
  onReuse,
  onSelect,
  onToggleCompare,
  onToggleExpanded,
}: TimelineRowProps) {
  const { targetPlatform } = usePlatform();
  const group = entry.group;
  const isGroup = entry.kind === "group";
  const item = entry.kind === "group" ? entry.group.representative : entry.item;
  const count = group.items.length;
  const previewURL = useBlobURL(item.previewBlob ?? item.imageBlob ?? null, item.imageB64 ?? null);
  const imageSrc = historyPreviewSrc(item, previewURL);
  const loadState = useImageLoadState(imageSrc || null);
  const nativeDrag = useNativeFileDrag(item.savedPath, { item });
  const dragSpec = buildHistoryItemDragExport(item);
  const isCurrent = isGroup ? historyPromptGroupContains(group, currentItemId) : item.id === currentItemId;
  const isCompare = isGroup ? historyPromptGroupContains(group, compareItemId) : item.id === compareItemId;
  const itemIsCompare = item.id === compareItemId;
  const label = historyPromptGroupLabel(group);

  function openMenuAt(event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    onOpenMenu(item, event.clientX, event.clientY);
  }

  // 「更多」按钮按元素位置开菜单，键盘按下去也能开在同一个地方。
  function openMenuFromButton(event: React.MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    onOpenMenu(item, Math.round(rect.left), Math.round(rect.bottom + 4));
  }

  function handleThumbMouseDown(event: React.MouseEvent<HTMLButtonElement>) {
    if (event.button === 2 || event.ctrlKey) {
      openMenuAt(event);
      return;
    }
    nativeDrag.onMouseDown(event);
  }

  function handleDragStart(event: React.DragEvent<HTMLButtonElement>) {
    if (!dragSpec) {
      event.preventDefault();
      return;
    }
    event.stopPropagation();
    if (shouldUseNativeFileDrag(targetPlatform, item.savedPath)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "copy";
    writeHistoryItemFileDragData(event.dataTransfer, item, dragSpec);
  }

  return (
    <div className={cx("wb-htl-row", isCurrent && "is-current", isCompare && "is-compare")} onContextMenu={openMenuAt}>
      <button
        type="button"
        className="wb-htl-thumb"
        aria-label={isGroup ? `展开同提示词的 ${count} 张` : "查看这张"}
        aria-expanded={isGroup ? expanded : undefined}
        data-tip={isGroup ? `同提示词 ${count} 张|点开看全部` : "查看|双击设为源图"}
        draggable={!!dragSpec && !nativeDrag.native}
        onClick={() => (isGroup ? onToggleExpanded(entry.key) : onSelect(item))}
        onDoubleClick={isGroup ? undefined : () => onReuse(item)}
        onMouseDown={handleThumbMouseDown}
        onDragStart={handleDragStart}
      >
        {loadState === "ready" ? (
          <img src={imageSrc} alt="" loading="lazy" decoding="async" draggable={false} />
        ) : (
          <span className="wb-hd-ph" aria-hidden="true" />
        )}
        {item.mode === "edit" ? (
          <span className="wb-hd-badge is-mode">
            <ImageIcon />
            图生图
          </span>
        ) : null}
        {isGroup ? (
          <span className="wb-hd-idx">
            <Layers />
            {count}
          </span>
        ) : null}
      </button>

      <div className="wb-htl-main">
        <div className="wb-htl-meta">
          <span className="wb-htl-time">
            <Clock3 className="wb-xs" />
            <span className="wb-num">{clockLabel(item.createdAt)}</span>
          </span>
          <span className="wb-tag">{sizeLabel(item.size)}</span>
          <span className="wb-tag">{qualityLabel(item.quality)}</span>
          {isGroup ? (
            <span className="wb-tag">
              <Layers className="wb-xs" />
              同提示词 {count} 张
            </span>
          ) : null}
          {isCurrent ? <span className="wb-tag is-accent">当前</span> : null}
          {isCompare ? <span className="wb-tag is-warn">对比 B</span> : null}
        </div>
        <p className="wb-htl-prompt">{label}</p>
        {item.revisedPrompt ? (
          <p className="wb-htl-rev">
            <b>优化后</b>
            {item.revisedPrompt}
          </p>
        ) : null}
      </div>

      <div className="wb-htl-acts">
        {isGroup ? (
          <>
            <button type="button" className="wb-btn is-sm" onClick={() => onSelect(item)}>查看最新</button>
            <button
              type="button"
              className="wb-icon-btn is-sm"
              aria-label={expanded ? "收起这一组" : "展开这一组"}
              aria-expanded={expanded}
              data-tip={`展开这一组|${count} 张同提示词`}
              onClick={() => onToggleExpanded(entry.key)}
            >
              {expanded ? <ChevronDown className="wb-sm" /> : <ChevronRight className="wb-sm" />}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="wb-btn is-sm" onClick={() => onSelect(item)}>查看</button>
            <button type="button" className="wb-btn is-sm" data-tip="设为源图|拿这张图接着改" onClick={() => onReuse(item)}>
              设为源图
            </button>
            <button
              type="button"
              className="wb-icon-btn is-sm"
              aria-label={itemIsCompare ? "退出对比" : "加入对比"}
              aria-pressed={itemIsCompare}
              data-tip={itemIsCompare ? "退出对比" : "加入对比|和画布上的图左右看"}
              onClick={() => onToggleCompare(itemIsCompare ? null : item)}
            >
              <Columns2 className="wb-sm" />
            </button>
            <button
              type="button"
              className="wb-icon-btn is-sm wb-htl-del"
              aria-label="删除"
              data-tip="删除"
              onClick={() => onDelete(item)}
            >
              <Trash2 className="wb-sm" />
            </button>
          </>
        )}
        <button type="button" className="wb-icon-btn is-sm" aria-label="更多" data-tip="更多" onClick={openMenuFromButton}>
          <Ellipsis className="wb-sm" />
        </button>
      </div>

      {isGroup && expanded ? (
        <div className="wb-htl-sub wb-hd-grid">
          {group.items.map((groupItem, index) => (
            <WbHistoryThumb
              key={groupItem.id}
              item={groupItem}
              index={index}
              isCurrent={groupItem.id === currentItemId}
              isCompare={groupItem.id === compareItemId}
              onOpenMenu={onOpenMenu}
              onReuse={onReuse}
              onSelect={onSelect}
              onToggleCompare={onToggleCompare}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
});
