import { useEffect } from "react";
import { getService } from "../runtime/hostBindings";

// macOS window chrome: the native menu bar and the traffic lights. All calls
// go through the bound Service and quietly do nothing when it is missing
// (browser previews, older backends).

// Emitted by the native menu bar (backend/mac_menu.go) with one of these.
export const MAC_MENU_EVENT = "mac-menu";

export const MAC_MENU_ACTIONS = [
  "about",
  "settings",
  "check-update",
  "new-tab",
  "close-tab",
  "open-image",
  "toggle-inspector",
  "toggle-history",
  "toggle-focus",
  "toggle-fullscreen",
  "history-timeline",
  "upstream-stats",
  "help",
  "project-home",
  "report-problem",
] as const;
export type MacMenuAction = (typeof MAC_MENU_ACTIONS)[number];

export function isMacMenuAction(value: unknown): value is MacMenuAction {
  return typeof value === "string" && (MAC_MENU_ACTIONS as readonly string[]).includes(value);
}

export type MacTitleBarMetrics = {
  native: boolean;
  lightsRight: number;
  lightsCenterY: number;
  fullscreen: boolean;
};

function callService<T>(method: string, ...args: unknown[]): Promise<T | null> {
  const fn = getService()?.[method];
  if (typeof fn !== "function") return Promise.resolve(null);
  try {
    return Promise.resolve(fn(...args) as T).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

// Finishes the native menu bar (Chinese Edit menu, Services, Hide Others…).
// Resolves false off macOS or without a native menu bar.
export function prepareMacMenu(): Promise<boolean> {
  return callService<boolean>("PrepareMacMenu").then((ready) => ready === true);
}

export function setMacViewMenuState(inspector: boolean, history: boolean, focus: boolean) {
  void callService("SetMacViewMenuState", inspector, history, focus);
}

export function setMacAppearance(mode: "light" | "dark" | "system") {
  void callService("SetMacAppearance", mode);
}

// Zooms, minimises or does nothing, as System Settings says for a double
// click on a title bar.
export function macTitleBarDoubleClick() {
  void callService("MacTitleBarDoubleClick");
}

// Title bar geometry in CSS pixels. Defaults match a unified toolbar on
// macOS 11 and later: 52px tall, buttons ending at 72px.
export const MAC_TITLEBAR_DEFAULT_HEIGHT = 52;
export const MAC_LIGHTS_DEFAULT_RIGHT = 72;
const LIGHTS_GAP = 12;

export function macTitleBarLayout(metrics: MacTitleBarMetrics | null): { height: number; lightsWidth: number } {
  if (!metrics?.native) {
    return { height: MAC_TITLEBAR_DEFAULT_HEIGHT, lightsWidth: MAC_LIGHTS_DEFAULT_RIGHT + LIGHTS_GAP };
  }
  const centre = Number(metrics.lightsCenterY);
  const right = Number(metrics.lightsRight);
  // Centre our content on the buttons; stay within sane bounds if AppKit
  // reports something odd (window not laid out yet).
  const height = Number.isFinite(centre) && centre >= 19 && centre <= 32
    ? Math.round(centre * 2)
    : MAC_TITLEBAR_DEFAULT_HEIGHT;
  if (metrics.fullscreen) return { height, lightsWidth: 0 };
  const lightsWidth = Number.isFinite(right) && right >= 40 && right <= 160
    ? Math.round(right) + LIGHTS_GAP
    : MAC_LIGHTS_DEFAULT_RIGHT + LIGHTS_GAP;
  return { height, lightsWidth };
}

function applyTitleBarLayout(layout: { height: number; lightsWidth: number }) {
  const root = document.documentElement;
  root.style.setProperty("--mac-titlebar-h", `${layout.height}px`);
  root.style.setProperty("--mac-lights-w", `${layout.lightsWidth}px`);
}

// Keeps --mac-titlebar-h and --mac-lights-w in step with the real traffic
// lights. Native full screen hides them, so the title bar content moves left.
export function useMacTitleBarMetrics(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let timers: number[] = [];
    let query = 0;
    const refresh = () => {
      const current = ++query;
      void callService<MacTitleBarMetrics>("MacTitleBarMetrics").then((metrics) => {
        if (!disposed && current === query) applyTitleBarLayout(macTitleBarLayout(metrics));
      });
    };
    // Entering or leaving full screen resizes the window while the animation
    // is still running, so look again once it has settled.
    const schedule = () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers = [window.setTimeout(refresh, 120), window.setTimeout(refresh, 900)];
    };
    applyTitleBarLayout(macTitleBarLayout(null));
    // Measure now, and again once the window has settled: at launch it may
    // still be laying out, and PrepareMacMenu may switch the toolbar style.
    refresh();
    schedule();
    window.addEventListener("resize", schedule);
    window.addEventListener("focus", schedule);
    return () => {
      disposed = true;
      timers.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener("resize", schedule);
      window.removeEventListener("focus", schedule);
      document.documentElement.style.removeProperty("--mac-titlebar-h");
      document.documentElement.style.removeProperty("--mac-lights-w");
    };
  }, [enabled]);
}
