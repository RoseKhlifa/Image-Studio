import { useEffect, useLayoutEffect, useState } from "react";
import { useStudioFields } from "../../../../state/useStudioFields";
import type { HistoryItem } from "../../../../types/domain";
import { useChat, type Query } from "../contracts";
import { Thumbnail, usePress } from "../library/filters";

const PAGE = 18;

function HistoryTile({
  item,
  active,
  onSelect,
  onLongPress,
}: {
  item: HistoryItem;
  active: boolean;
  onSelect: () => void;
  onLongPress: () => void;
}) {
  const press = usePress(onSelect, onLongPress);
  return (
    <button
      type="button"
      className="isc-bench-ht"
      data-active={active}
      aria-label={item.prompt || "放回画布"}
      aria-pressed={active}
      {...press}
    >
      <Thumbnail item={item} />
      <span className="isc-bench-tag2">{item.mode === "edit" ? "图生图" : "文生图"}</span>
    </button>
  );
}

type ContentProps = {
  onPicked?: () => void;
  showHeader?: boolean;
};

export function BenchHistoryContent({ onPicked, showHeader = true }: ContentProps) {
  const { chat, nav } = useChat();
  const { currentImage, setField, setCompareB } = useStudioFields(["currentImage", "setField", "setCompareB"]);
  const [mode, setMode] = useState<Query["mode"]>("all");
  const [limit, setLimit] = useState(PAGE);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [page, setPage] = useState<{
    items: HistoryItem[];
    total: number;
    complete: boolean;
    mode: Query["mode"];
    limit: number;
    revision: number;
    sessionId: string;
  }>();

  const sessionId = chat.current;
  const { revision, query } = chat;

  useEffect(() => {
    let active = true;
    setFailed(false);
    const previous =
      page &&
      page.limit < limit &&
      page.revision === revision &&
      page.mode === mode &&
      page.sessionId === sessionId
        ? page.items
        : [];

    async function load() {
      let items = previous;
      do {
        const result = await query({
          scope: "session",
          sessionId,
          mode,
          keyword: "",
          offset: items.length,
          limit: Math.min(PAGE, limit - items.length),
        });
        if (!active) return;
        items = items.concat(result.items);
        if (!result.items.length || items.length >= result.total || items.length >= limit) {
          setPage({ ...result, items, mode, limit, revision, sessionId });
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
  }, [sessionId, mode, limit, revision, attempt, query]);

  function changeMode(next: Query["mode"]) {
    if (next === mode) return;
    setMode(next);
    setLimit(PAGE);
    setPage(undefined);
  }

  function putOnCanvas(item: HistoryItem) {
    setCompareB(null);
    setField("resultGridOpen", false);
    setField("currentImage", item);
    onPicked?.();
  }

  const totalLabel = page ? `${page.total}${page.complete ? "" : "+"} 张` : "…";

  return (
    <>
      {showHeader && (
        <header className="isc-sheet-head">
          <h2>这张画布的历史</h2>
          <span className="isc-bench-hcount">{totalLabel}</span>
        </header>
      )}
      <div className="isc-bench-seg" role="tablist" aria-label="历史筛选">
        {(
          [
            ["all", "全部"],
            ["generate", "文生图"],
            ["edit", "图生图"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => changeMode(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {failed ? (
        <div className="isc-bench-hempty">
          <p>历史记录加载失败</p>
          <button type="button" className="isc-btn" data-tone="plain" data-size="sm" onClick={() => retry((n) => n + 1)}>
            重试
          </button>
        </div>
      ) : !page ? (
        <div className="isc-bench-hempty">正在加载…</div>
      ) : page.items.length === 0 ? (
        <div className="isc-bench-hempty">{mode === "all" ? "这张画布还没有生成记录" : "当前筛选下没有记录"}</div>
      ) : (
        <>
          <div className="isc-bench-htiles">
            {page.items.map((item) => (
              <HistoryTile
                key={item.id}
                item={item}
                active={currentImage?.id === item.id}
                onSelect={() => putOnCanvas(item)}
                onLongPress={() => nav.show({ kind: "actions", item })}
              />
            ))}
          </div>
          {page.items.length < page.total && (
            <button
              type="button"
              className="isc-btn isc-bench-hmore"
              data-tone="plain"
              data-size="sm"
              data-block="true"
              onClick={() => setLimit((n) => n + PAGE)}
            >
              加载更多
            </button>
          )}
        </>
      )}

      <div className="isc-bench-hint">点一张放回画布，长按可以设为参考图、复制提示词或删除</div>
    </>
  );
}

export function BenchHistorySheet({ onClose }: { onClose: () => void }) {
  const { nav } = useChat();
  useLayoutEffect(() => nav.register("bench-history", onClose), [nav, onClose]);

  return (
    <>
      <div className="isc-bench-scrim" aria-hidden="true" onClick={onClose} />
      <section role="dialog" aria-modal="true" aria-label="这张画布的历史" className="isc-bench-sheet">
        <button type="button" className="isc-sheet-dismiss" aria-label="关闭画布历史" onClick={onClose}>
          <span className="isc-handle" />
        </button>
        <BenchHistoryContent onPicked={onClose} />
      </section>
    </>
  );
}
