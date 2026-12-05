import { createContext, useContext, useEffect, useRef } from "react";

// Settings dialog pages, in nav order. "upstream" merges the old upstream
// config modal into settings.
export const WB_SETTINGS_PAGES = ["upstream", "runtime", "output", "notify", "look", "data", "about"] as const;
export type WbSettingsPageId = (typeof WB_SETTINGS_PAGES)[number];

export const WB_SETTINGS_PAGE_LABELS: Record<WbSettingsPageId, string> = {
  upstream: "上游接口",
  runtime: "运行与网络",
  output: "输出与缓存",
  notify: "通知与提示",
  look: "外观",
  data: "数据与重置",
  about: "关于与反馈",
};

// Opening settings on a given page from elsewhere (the macOS menu's 关于
// Image Studio). The settings gate listens while the workbench is mounted.
type WbSettingsPageListener = (page: WbSettingsPageId) => void;
const pageListeners = new Set<WbSettingsPageListener>();

export function openWbSettingsPage(page: WbSettingsPageId) {
  pageListeners.forEach((listener) => listener(page));
}

export function onWbSettingsPageRequest(listener: WbSettingsPageListener): () => void {
  pageListeners.add(listener);
  return () => {
    pageListeners.delete(listener);
  };
}

// A page with unsaved edits (the upstream editor) registers a leave guard.
// The settings dialog asks every guard before it closes; a guard returns
// false (or resolves false, e.g. after wbConfirm) to keep the dialog open.
// Pages stay mounted while the dialog is open, so switching pages keeps drafts.
export type WbLeaveGuard = () => boolean | Promise<boolean>;

export type WbSettingsGuards = {
  register: (guard: WbLeaveGuard) => () => void;
};

export const WbSettingsGuardContext = createContext<WbSettingsGuards | null>(null);

export function useWbSettingsLeaveGuard(guard: WbLeaveGuard) {
  const guards = useContext(WbSettingsGuardContext);
  const guardRef = useRef(guard);
  guardRef.current = guard;
  useEffect(() => guards?.register(() => guardRef.current()), [guards]);
}
