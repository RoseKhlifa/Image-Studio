import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Ellipsis, Search } from "lucide-react";
import { Modal } from "../../../../components/common/Modal";
import { buildHistoryPromptGroups } from "../../../../components/history/historyPromptGroups";
import { RawResponseModal } from "../../../../components/history/RawResponseModal";
import { useHistoryContextMenu } from "../../../../components/history/useHistoryContextMenu";
import { useStudioStore } from "../../../../state/studioStore";
import type { HistoryItem } from "../../../../types/domain";
import { useChat, type Query, type ResultActions } from "../contracts";
import { dayLabel, Thumbnail, usePress } from "./filters";

type Props = { scope: Query["scope"]; actions: ResultActions };
const PAGE = 36;
type View = {
  keyword: string;
  mode: Query["mode"];
  limit: number;
  selected: string[];
  expanded: string[];
  top: number;
};
const cache = new Map<string, View>();
const initial: View = { keyword: "", mode: "all", limit: PAGE, selected: [], expanded: [], top: 0 };
const store = useStudioStore.getState;

function Tile({
  item,
  open,
  menu,
  selected,
  count,
}: {
  item: HistoryItem;
  open: () => void;
  menu: () => void;
  selected: boolean;
  count: number;
}) {
  const press = usePress(open, menu);
  return (
    <div className="isc-work">
      <button {...press} aria-label={item.prompt || "查看作品"} aria-pressed={selected}>
        <Thumbnail item={item} />
        {selected ? (
          <b>
            <Check size={16} />
          </b>
        ) : count > 1 ? (
          <b>{count} 张</b>
        ) : null}
      </button>
      <button aria-label="更多" onClick={menu}>
        <Ellipsis size={20} />
      </button>
    </div>
  );
}

export function Gallery(props: Props) {
  const { chat } = useChat();
  const sessionId = props.scope === "session" ? chat.current : undefined;
  const id = JSON.stringify([props.scope, sessionId]);
  return <Browser key={id} id={id} sessionId={sessionId} {...props} />;
}

function Browser({ scope, actions, id, sessionId }: Props & { id: string; sessionId?: string }) {
  const { chat, nav } = useChat();
  const [view, setView] = useState(() => cache.get(id) ?? initial);
  const { keyword, mode, limit, selected, expanded } = view;
  const list = useRef<HTMLDivElement>(null);
  const top = useRef(view.top);
  const restore = useRef(true);
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState<{
    items: HistoryItem[];
    total: number;
    complete: boolean;
    limit: number;
    revision: number;
    mode: Query["mode"];
    keyword: string;
  }>();
  const [selecting, select] = useState(!!selected.length);
  const archive = scope === "archive";
  const { revision, query } = chat;
  useLayoutEffect(() => {
    cache.delete(id);
    cache.set(id, { ...view, top: top.current });
    if (cache.size > 12) cache.delete(cache.keys().next().value!);
  }, [id, view]);
  useLayoutEffect(() => {
    if (page && restore.current && list.current) {
      list.current.scrollTop = top.current;
      restore.current = false;
    }
  }, [page]);
  useEffect(() => {
    let active = true;
    setFailed(false);
    // Append only the next page. Index changes invalidate all prior offsets.
    const previous =
      page &&
      page.limit < limit &&
      page.revision === revision &&
      page.keyword === keyword &&
      page.mode === mode
        ? page.items
        : [];
    async function load() {
      let items = previous;
      do {
        const result = await query({
          scope,
          sessionId,
          mode,
          keyword,
          offset: items.length,
          limit: Math.min(PAGE, limit - items.length),
        });
        if (!active) return;
        items = items.concat(result.items);
        if (!result.items.length || items.length >= result.total || items.length >= limit) {
          setPage({ ...result, items, limit, revision, keyword, mode });
          if (result.complete) {
            const ids = new Set(items.map((i) => i.id));
            setView((v) => ({ ...v, selected: v.selected.filter((i) => ids.has(i)) }));
          }
          return;
        }
      } while (active);
    }
    load().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [scope, sessionId, mode, keyword, revision, limit, attempt]);
  function filter(change: Pick<View, "mode" | "keyword">) {
    if (change.mode === mode && change.keyword === keyword) return;
    setPage(undefined);
    setView({ ...initial, ...change });
    select(false);
    top.current = 0;
  }
  const compareItemId = useStudioStore((s) => s.compareB?.id);
  const currentImageId = useStudioStore((s) => s.currentImage?.id);
  const history = useHistoryContextMenu({
    compareItemId,
    currentImageId,
    pushToast: store().pushToast,
    onOpenDetail: (item) => store().openResultDetail(item),
    onApplyParams: (item) => {
      store().applyHistoryParams(item);
      nav.home();
    },
    onDelete: async (item) => {
      if (!archive && window.confirm("删除这张作品？删除后无法恢复。")) {
        await store().deleteHistoryItem(item.id);
        retry((n) => n + 1);
      }
    },
    onToggleStar: archive ? undefined : (item) => store().toggleHistoryStar(item.id),
    onToggleCompare: (item) => store().setCompareB(compareItemId === item.id ? null : item),
    onRegenerate: (item) => {
      if (!archive && !chat.busy) {
        nav.home();
        void chat.rerun(item);
      }
    },
    onReuseAsSource: async (item) => {
      if (chat.busy || (archive && !(await chat.activate()))) return;
      nav.home();
      await actions.edit(item, false);
    },
  });
  const item = history.menu?.item;
  const original = (item as (HistoryItem & { sessionId?: string }) | undefined)?.sessionId;
  const days = new Map<string, HistoryItem[]>();
  for (const work of page?.items ?? []) {
    const day = dayLabel(work.createdAt, undefined, true);
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(work);
  }
  function tile(work: HistoryItem, count = 1, group = "") {
    const checked = selected.includes(work.id);
    function open() {
      if (selecting)
        setView({
          ...view,
          selected: checked ? selected.filter((i) => i !== work.id) : [...selected, work.id],
        });
      else if (count > 1) setView({ ...view, expanded: [...expanded, group] });
      else actions.open(work);
    }
    return (
      <Tile
        key={work.id}
        item={work}
        count={count}
        selected={checked}
        open={open}
        menu={() => history.openMenu(work, 0, 0)}
      />
    );
  }
  async function remove(all = false) {
    if (
      archive ||
      !window.confirm(all ? "清空所有作品和以前的记录？此操作无法撤销。" : "删除选中的作品？此操作无法撤销。")
    )
      return;
    if (all) await store().clearHistory();
    else await store().deleteHistoryItems(selected);
    select(false);
    setView({ ...view, selected: [] });
    retry((n) => n + 1);
  }
  return (
    <div className="isc-gallery">
      <div className="isc-gallery-bar">
        <label>
          <Search size={18} />
          <input
            type="search"
            placeholder="搜索作品"
            aria-label="搜索作品"
            value={keyword}
            onChange={(e) => filter({ keyword: e.target.value, mode })}
          />
        </label>
        {!archive && (
          <button
            onClick={() => {
              select(!selecting);
              setView({ ...view, selected: [] });
            }}
          >
            {selecting ? "取消" : "多选"}
          </button>
        )}
      </div>
      <div className="isc-library-tabs">
        {(["all", "generate", "edit"] as const).map((value, index) => (
          <button key={value} aria-pressed={mode === value} onClick={() => filter({ mode: value, keyword })}>
            {["全部", "文生图", "图生图"][index]}
          </button>
        ))}
      </div>
      <div
        ref={list}
        className="isc-gallery-list"
        onScroll={(e) => {
          top.current = e.currentTarget.scrollTop;
          const saved = cache.get(id);
          if (saved) saved.top = top.current;
        }}
      >
        <small role="status">
          {failed
            ? "加载失败"
            : !page
              ? "正在加载…"
              : !page.complete
                ? page.total + " 张 · 统计中…"
                : page.total
                  ? page.total + " 张"
                  : "没有找到作品"}
        </small>
        {Array.from(days, ([day, works]) => (
          <section key={day}>
            <h3>{day}</h3>
            <div className="isc-work-grid">
              {buildHistoryPromptGroups(works).flatMap((g) => {
                const key = day + g.key;
                return selecting || expanded.includes(key)
                  ? g.items.map((i) => tile(i))
                  : [tile(g.representative, g.items.length, key)];
              })}
            </div>
          </section>
        ))}
        {failed ? (
          <button className="isc-btn" onClick={() => retry((n) => n + 1)}>
            重试
          </button>
        ) : (
          page &&
          page.items.length < page.total && (
            <button
              className="isc-btn"
              data-block="true"
              onClick={() => setView({ ...view, limit: limit + PAGE })}
            >
              加载更多
            </button>
          )
        )}
      </div>
      {selecting && (
        <div className="isc-gallery-bar">
          <button disabled={!selected.length} onClick={() => remove()}>
            删除选中（{selected.length}）
          </button>
          {scope === "all" && !keyword && mode === "all" && (
            <button onClick={() => remove(true)}>清空全部作品</button>
          )}
        </div>
      )}
      {item && (
        <Modal open title="作品操作" onClose={history.closeMenu} backdropClassName="isc-library-sheet">
          <div className="isc-library-menu">
            {original && !archive && (
              <button
                onClick={async () => {
                  history.closeMenu();
                  if (await chat.activate(original)) nav.home();
                }}
              >
                回到原对话
              </button>
            )}
            <button
              onClick={() => {
                history.closeMenu();
                void actions.save(item);
              }}
            >
              保存到相册
            </button>
            {history
              .buildMenu(item)
              .filter((a) => !archive || (!a.danger && a.label !== "用这组参数重新生成"))
              .map((a) => (
                <button
                  key={a.label}
                  disabled={a.disabled}
                  data-danger={a.danger}
                  onClick={() => {
                    history.closeMenu();
                    a.onClick();
                  }}
                >
                  {a.icon}
                  {a.label === "设为源图" ? "接着改" : a.label}
                </button>
              ))}
          </div>
        </Modal>
      )}
      {history.rawPath && <RawResponseModal path={history.rawPath} onClose={history.closeRaw} />}
    </div>
  );
}
