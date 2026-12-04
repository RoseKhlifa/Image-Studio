import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type React from "react";
import { Bell, Database, Globe, HardDrive, Info, Palette, Server, X } from "lucide-react";
import { WbDialog } from "./WbDialog";
import { WbSettingsAbout } from "./WbSettingsAbout";
import { WbSettingsData } from "./WbSettingsData";
import { WbSettingsLook } from "./WbSettingsLook";
import { WbSettingsNotify } from "./WbSettingsNotify";
import { WbSettingsOutput } from "./WbSettingsOutput";
import { WbSettingsRuntime } from "./WbSettingsRuntime";
import { WbUpstreamPage } from "./WbUpstreamPage";
import {
  WB_SETTINGS_PAGES,
  WB_SETTINGS_PAGE_LABELS,
  WbSettingsGuardContext,
  type WbLeaveGuard,
  type WbSettingsGuards,
  type WbSettingsPageId,
} from "./wbSettingsPages";
import "./wb-settings.css";

const PAGE_ICONS: Record<WbSettingsPageId, React.ReactNode> = {
  upstream: <Server />,
  runtime: <Globe />,
  output: <HardDrive />,
  notify: <Bell />,
  look: <Palette />,
  data: <Database />,
  about: <Info />,
};

export type WbSettingsDialogProps = {
  page: WbSettingsPageId;
  onPageChange: (page: WbSettingsPageId) => void;
  onClose: () => void;
};

// 设置弹窗：左边分类，右边当前分页。页面第一次打开后就一直挂着（只是 hidden），
// 这样上游页没保存的草稿不会因为切页丢掉；离开弹窗前先问一遍已注册的 leave guard。
export function WbSettingsDialog({ page, onPageChange, onClose }: WbSettingsDialogProps) {
  const titleId = useId();
  const navRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const guardsRef = useRef<Set<WbLeaveGuard>>(new Set());
  // 守卫还在问（可能弹了确认框）时，忽略后面重复的关闭请求。
  const closingRef = useRef(false);
  // 第一次打开落在上游页时，焦点交给那一页自己的 data-autofocus。
  const navTakesFocus = useRef(page !== "upstream").current;
  const [visited, setVisited] = useState<WbSettingsPageId[]>([page]);
  if (!visited.includes(page)) setVisited([...visited, page]);

  const guards = useMemo<WbSettingsGuards>(() => ({
    register: (guard) => {
      guardsRef.current.add(guard);
      return () => {
        guardsRef.current.delete(guard);
      };
    },
  }), []);

  const guardedClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    const pending = Array.from(guardsRef.current);
    const ask = async () => {
      try {
        for (const guard of pending) {
          if (!(await guard())) return;
        }
        onCloseRef.current();
      } finally {
        closingRef.current = false;
      }
    };
    // 守卫抛错时保守处理：弹窗留着，不丢掉用户填的东西。
    ask().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [page]);

  function onNavKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (delta === 0 || event.defaultPrevented) return;
    event.preventDefault();
    const index = WB_SETTINGS_PAGES.indexOf(page);
    const next = WB_SETTINGS_PAGES[(index + delta + WB_SETTINGS_PAGES.length) % WB_SETTINGS_PAGES.length];
    onPageChange(next);
    navRef.current?.querySelector<HTMLElement>(`[data-page="${next}"]`)?.focus();
  }

  function renderPage(id: WbSettingsPageId) {
    const hidden = id !== page;
    switch (id) {
      case "upstream":
        // 上游页的 props 是固定的，用一层 div 来藏它。
        return <div key={id} hidden={hidden}><WbUpstreamPage onClose={guardedClose} /></div>;
      case "runtime":
        return <WbSettingsRuntime key={id} hidden={hidden} />;
      case "output":
        return <WbSettingsOutput key={id} hidden={hidden} />;
      case "notify":
        return <WbSettingsNotify key={id} hidden={hidden} />;
      case "look":
        return <WbSettingsLook key={id} hidden={hidden} />;
      case "data":
        return <WbSettingsData key={id} hidden={hidden} />;
      case "about":
        return <WbSettingsAbout key={id} hidden={hidden} />;
    }
  }

  return (
    <WbDialog open onClose={guardedClose} bare width={900} height={640} labelledBy={titleId} className="wb-set">
      <nav className="wb-set-nav" aria-label="设置分类" ref={navRef} onKeyDown={onNavKeyDown}>
        <h2>设置</h2>
        {WB_SETTINGS_PAGES.map((id) => (
          <button
            key={id}
            type="button"
            data-page={id}
            data-autofocus={navTakesFocus && id === page ? "" : undefined}
            aria-current={id === page ? "page" : undefined}
            onClick={() => onPageChange(id)}
          >
            {PAGE_ICONS[id]}
            {WB_SETTINGS_PAGE_LABELS[id]}
          </button>
        ))}
      </nav>
      <div className="wb-set-main">
        <div className="wb-set-top">
          <h3 id={titleId}>{WB_SETTINGS_PAGE_LABELS[page]}</h3>
          <button type="button" className="wb-icon-btn" aria-label="关闭设置" data-tip="关闭|Esc" onClick={guardedClose}>
            <X />
          </button>
        </div>
        <div className="wb-set-body wb-scroll" ref={bodyRef}>
          <WbSettingsGuardContext.Provider value={guards}>
            {visited.map(renderPage)}
          </WbSettingsGuardContext.Provider>
        </div>
      </div>
    </WbDialog>
  );
}
