import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type React from "react";
import { Check, ChevronDown, LoaderCircle, Plus, RefreshCw, Search, Settings2, TriangleAlert } from "lucide-react";
import {
  buildModelChoices,
  defaultActiveRow,
  rememberRecentModel,
  requestModelSlot,
  type ModelChoiceRow,
  type RequestModelField,
  type RequestModelSlot,
} from "../../../lib/modelChoices";
import { buildUpstreamModelCatalog, type UpstreamModelCatalog } from "../../../lib/upstreamModels";
import { useStudioStore } from "../../../state/studioStore";
import type { UpstreamProfile } from "../../../types/domain";
import { probeCurrentUpstream } from "../../runtime/host";
import { cx, Flyout, useFlyout } from "./wbPrimitives";

// ---------- upstream model lists, fetched once per channel per session ----------

type CatalogEntry =
  | { status: "loading" }
  | { status: "ready"; catalog: UpstreamModelCatalog }
  | { status: "error"; message: string };

const catalogs = new Map<string, CatalogEntry>();
const catalogListeners = new Set<() => void>();

function setCatalog(key: string, entry: CatalogEntry) {
  catalogs.set(key, entry);
  catalogListeners.forEach((listener) => listener());
}

function subscribeCatalogs(listener: () => void) {
  catalogListeners.add(listener);
  return () => {
    catalogListeners.delete(listener);
  };
}

function catalogKey(profile: UpstreamProfile): string {
  return [profile.id, profile.provider ?? "openai", profile.apiMode, profile.baseURL.trim()].join("|");
}

async function loadCatalog(profile: UpstreamProfile) {
  const key = catalogKey(profile);
  const state = useStudioStore.getState();
  // The key in the store belongs to the active channel only.
  if (catalogs.get(key)?.status === "loading" || state.activeProfileId !== profile.id) return;
  setCatalog(key, { status: "loading" });
  try {
    // Only the list is wanted: SSE skips the WebSocket handshake test.
    const result = await probeCurrentUpstream(
      profile.baseURL.trim(),
      state.apiKey.trim(),
      state.proxyMode,
      state.proxyURL,
      profile.apiMode,
      "sse",
      profile.allowInsecureConnection === true,
      undefined,
      profile.provider ?? "openai",
      profile.customHeaders,
    );
    setCatalog(key, { status: "ready", catalog: buildUpstreamModelCatalog(result.models ?? []) });
  } catch (error) {
    setCatalog(key, { status: "error", message: error instanceof Error ? error.message : String(error) });
  }
}

// ---------- models picked here before, per channel and field ----------

const RECENT_STORAGE_KEY = "image-studio.wb.recentModels";

function recentKeyFor(profileId: string, field: RequestModelField): string {
  return `${profileId}:${field}`;
}

function readRecentMap(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(RECENT_STORAGE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function readRecentModels(key: string): string[] {
  const list = readRecentMap()[key];
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
}

function writeRecentModels(key: string, list: string[], profiles: readonly UpstreamProfile[]) {
  try {
    const map = readRecentMap();
    map[key] = list;
    // Lists of deleted channels go with them.
    for (const entry of Object.keys(map)) {
      if (!profiles.some((profile) => entry.startsWith(`${profile.id}:`))) delete map[entry];
    }
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Blocked storage: the list starts empty next time.
  }
}

function protocolLabel(profile: UpstreamProfile): string {
  const provider = profile.provider ?? "openai";
  if (provider === "google") return "Gemini 原生";
  if (provider === "grok") return "Grok 原生";
  return profile.apiMode === "responses" ? "Responses" : "Images API";
}

function rowKey(row: ModelChoiceRow): string {
  return `${row.kind}:${row.id.toLowerCase()}`;
}

// Model switcher left of the submit button. It writes the same field as the
// request model on the upstream page, on the active channel, so the change
// holds for every tab and for the next run.
export function WbComposerModel({ running }: { running: boolean }) {
  const profile = useStudioStore((state) => state.profiles.find((item) => item.id === state.activeProfileId) ?? null);
  const updateProfile = useStudioStore((state) => state.updateProfile);
  const openUpstreamConfig = useStudioStore((state) => state.openUpstreamConfig);
  const flyout = useFlyout();
  const slot = useMemo(() => (profile ? requestModelSlot(profile) : null), [profile]);
  if (!profile || !slot) return null;

  const fieldLabel = slot.field === "textModelID" ? "请求模型" : "生图模型";
  const tip = running
    ? "切换模型|从下一次生成开始生效"
    : `切换模型|${fieldLabel} · ${profile.name.replace(/\|/g, "/")}`;

  function pick(row: ModelChoiceRow) {
    if (!profile || !slot) return;
    flyout.close();
    flyout.anchorRef.current?.focus();
    if (row.pick === slot.value) return;
    // Keep the model being replaced too, so switching back is one click even
    // when it was set on the upstream page.
    const key = recentKeyFor(profile.id, slot.field);
    const recent = rememberRecentModel(rememberRecentModel(readRecentModels(key), slot.value), row.pick);
    writeRecentModels(key, recent, useStudioStore.getState().profiles);
    void updateProfile(profile.id, slot.field === "textModelID" ? { textModelID: row.pick } : { imageModelID: row.pick });
  }

  function manage() {
    flyout.close();
    openUpstreamConfig("app");
  }

  return (
    <>
      <button
        type="button"
        className="wb-cmp-model"
        data-tip={tip}
        aria-label={`${fieldLabel}：${slot.effective}`}
        {...flyout.anchorProps}
      >
        <span>{slot.effective}</span>
        <ChevronDown className="wb-xs" aria-hidden="true" />
      </button>
      <Flyout
        anchorRef={flyout.anchorRef}
        open={flyout.open}
        onClose={flyout.close}
        side="top"
        align="end"
        role="dialog"
        ariaLabel="切换模型"
        className="wb-mdl-fly"
      >
        <WbModelPanel profile={profile} slot={slot} fieldLabel={fieldLabel} onPick={pick} onManage={manage} />
      </Flyout>
    </>
  );
}

// Mounted only while the flyout is open. The search box keeps the focus and
// the arrow keys move a highlight through the rows, as in a combobox.
function WbModelPanel({
  profile,
  slot,
  fieldLabel,
  onPick,
  onManage,
}: {
  profile: UpstreamProfile;
  slot: RequestModelSlot;
  fieldLabel: string;
  onPick: (row: ModelChoiceRow) => void;
  onManage: () => void;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollToActive = useRef(false);
  const [query, setQuery] = useState("");
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [recent] = useState(() => readRecentModels(recentKeyFor(profile.id, slot.field)));
  const key = catalogKey(profile);
  const entry = useSyncExternalStore(subscribeCatalogs, () => catalogs.get(key));
  const catalog = entry?.status === "ready" ? entry.catalog : null;
  const { rows, hiddenUpstream } = useMemo(
    () => buildModelChoices(slot, catalog, recent, query),
    [slot, catalog, recent, query],
  );
  const activeIndex = useMemo(() => {
    const index = activeKey === null ? -1 : rows.findIndex((row) => rowKey(row) === activeKey);
    return index >= 0 ? index : defaultActiveRow(rows, query);
  }, [rows, activeKey, query]);

  // First open of a channel this session, or the last try failed.
  useEffect(() => {
    const current = catalogs.get(key);
    if (!current || current.status === "error") void loadCatalog(profile);
  }, [key, profile]);

  // The flyout measures itself hidden first; focus once it is on screen.
  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!scrollToActive.current) return;
    scrollToActive.current = false;
    listRef.current?.querySelector<HTMLElement>(".wb-mdl-row.is-active")?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  function move(step: 1 | -1) {
    if (rows.length === 0) return;
    const next = activeIndex < 0
      ? (step > 0 ? 0 : rows.length - 1)
      : (activeIndex + step + rows.length) % rows.length;
    scrollToActive.current = true;
    setActiveKey(rowKey(rows[next]));
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    // Also keeps Ctrl+Enter from starting a run from in here.
    event.preventDefault();
    if (activeIndex >= 0) onPick(rows[activeIndex]);
  }

  const loading = entry?.status === "loading";
  const upstreamRows = rows.filter((row) => row.kind === "upstream").length;

  return (
    <>
      <div className="wb-mdl-head">
        <div className="wb-mdl-title">
          <b>{fieldLabel}</b>
          <span className="wb-mdl-chan">{profile.name}</span>
          <span className="wb-tag">{protocolLabel(profile)}</span>
        </div>
        <label className="wb-mdl-search">
          <Search className="wb-sm" aria-hidden="true" />
          <input
            ref={inputRef}
            className="wb-bare"
            type="text"
            role="combobox"
            aria-label="搜索或输入模型 ID"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
            placeholder="搜索或输入模型 ID"
            spellCheck={false}
            autoComplete="off"
            maxLength={200}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveKey(null);
            }}
            onKeyDown={onKeyDown}
          />
        </label>
      </div>

      <div ref={listRef} id={listId} className="wb-mdl-list wb-scroll" role="listbox" aria-label="可选模型">
        {rows.map((row, index) => {
          const previous = rows[index - 1];
          const header = row.kind === "recent" && previous?.kind !== "recent"
            ? "最近用过"
            : row.kind === "upstream" && previous?.kind !== "upstream"
              ? `上游模型 · ${upstreamRows + hiddenUpstream}`
              : null;
          return (
            <ModelRow
              key={rowKey(row)}
              id={`${listId}-${index}`}
              row={row}
              header={header}
              resetLabel={slot.recommended ? "推荐" : "默认"}
              active={index === activeIndex}
              onHover={() => {
                if (index !== activeIndex) setActiveKey(rowKey(row));
              }}
              onPick={() => onPick(row)}
            />
          );
        })}
        {hiddenUpstream > 0 ? <div className="wb-mdl-note">还有 {hiddenUpstream} 个，输入关键字筛选</div> : null}
        {loading ? (
          <div className="wb-mdl-note">
            <LoaderCircle className="wb-sm wb-spin" aria-hidden="true" />
            正在拉取上游模型列表
          </div>
        ) : entry?.status === "error" ? (
          <div className="wb-mdl-note is-error">
            <TriangleAlert className="wb-sm" aria-hidden="true" />
            <span className="wb-mdl-err" data-tip={entry.message} data-tip-long="">拉取模型列表失败：{entry.message}</span>
          </div>
        ) : catalog && catalog.all.length === 0 && !query.trim() ? (
          <div className="wb-mdl-note">上游没有返回模型列表，可以直接输入模型 ID</div>
        ) : null}
      </div>

      <div className="wb-mdl-foot">
        <button type="button" className="wb-btn-ghost" disabled={loading} onClick={() => void loadCatalog(profile)}>
          <RefreshCw className="wb-xs" aria-hidden="true" />
          {entry?.status === "error" ? "重试" : "刷新列表"}
        </button>
        <button type="button" className="wb-btn-ghost" onClick={onManage}>
          <Settings2 className="wb-xs" aria-hidden="true" />
          上游设置
        </button>
      </div>
    </>
  );
}

function ModelRow({
  id,
  row,
  header,
  resetLabel,
  active,
  onHover,
  onPick,
}: {
  id: string;
  row: ModelChoiceRow;
  header: string | null;
  resetLabel: string;
  active: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  return (
    <>
      {header ? <div className="wb-mhead" role="presentation">{header}</div> : null}
      <button
        type="button"
        id={id}
        role="option"
        aria-selected={active}
        tabIndex={-1}
        className={cx("wb-mi wb-mdl-row", active && "is-active", row.current && "is-current", row.kind === "custom" && "is-custom")}
        // The search box keeps the focus; the click still lands.
        onMouseDown={(event) => event.preventDefault()}
        onMouseMove={onHover}
        onClick={onPick}
      >
        {row.kind === "custom" ? (
          <>
            <Plus className="wb-sm" aria-hidden="true" />
            <span className="wb-mi-label">使用 <span className="wb-num">{row.id}</span></span>
          </>
        ) : row.kind === "reset" ? (
          <>
            <span className="wb-mi-label">{resetLabel}</span>
            <span className="wb-mi-meta">{row.id}</span>
          </>
        ) : (
          <span className="wb-mi-label wb-num">{row.id}</span>
        )}
        <Check className="wb-mi-check" aria-hidden="true" />
      </button>
    </>
  );
}
