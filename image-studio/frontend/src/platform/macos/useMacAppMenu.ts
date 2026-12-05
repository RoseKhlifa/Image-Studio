import { useEffect, useRef } from "react";
import { isModalDialogOpen } from "../../components/common/modalState";
import { useStudioStore } from "../../state/studioStore";
import { openExternalURLForPlatform } from "../android/bridge";
import { EventsOn, OpenExternalURL } from "../runtime/host";
import { openWbSettingsPage } from "../windows/workbench/wbSettingsPages";
import type { WorkbenchLayout } from "../windows/workbench/workbenchLayout";
import { isMacMenuAction, MAC_MENU_EVENT, prepareMacMenu, setMacViewMenuState, type MacMenuAction } from "./macWindow";

const REPO_URL = "https://github.com/RoseKhlifa/Image-Studio";
const ISSUES_URL = "https://github.com/RoseKhlifa/Image-Studio/issues";

// Menu commands that act on the workspace behind an open dialog. A native
// app greys these out while a sheet is up; here they are ignored.
const WORKSPACE_ACTIONS: ReadonlySet<MacMenuAction> = new Set<MacMenuAction>([
  "new-tab",
  "close-tab",
  "open-image",
  "toggle-inspector",
  "toggle-history",
  "toggle-focus",
  "toggle-fullscreen",
  "history-timeline",
  "upstream-stats",
]);

export type MacMenuHandlers = {
  layout: Pick<WorkbenchLayout, "toggleInspector" | "toggleHistory" | "toggleFocusMode">;
  openHelp: () => void;
};

export function runMacMenuAction(action: MacMenuAction, handlers: MacMenuHandlers) {
  const state = useStudioStore.getState();
  if (WORKSPACE_ACTIONS.has(action) && isModalDialogOpen()) return;
  switch (action) {
    case "about":
      // Switches pages when settings is already open; stays out of the way of
      // any other dialog.
      if (isModalDialogOpen() && !state.settingsOpen && !state.upstreamModalOpen) return;
      openWbSettingsPage("about");
      return;
    case "settings":
      if (isModalDialogOpen() && !state.settingsOpen && !state.upstreamModalOpen) return;
      state.openSettings();
      return;
    case "check-update":
      void state.checkForAppUpdatesManually();
      return;
    case "new-tab":
      state.newWorkspace();
      return;
    case "close-tab":
      // The last tab stays: closing it would leave an empty window.
      if (state.workspaces.length > 1) state.closeWorkspace(state.activeWorkspaceId);
      return;
    case "open-image":
      void state.selectSourceImage();
      return;
    case "toggle-inspector":
      handlers.layout.toggleInspector();
      return;
    case "toggle-history":
      handlers.layout.toggleHistory();
      return;
    case "toggle-focus":
      handlers.layout.toggleFocusMode();
      return;
    case "toggle-fullscreen":
      void state.toggleFullscreen();
      return;
    case "history-timeline":
      state.openHistoryTimeline();
      return;
    case "upstream-stats":
      state.openUpstreamStats();
      return;
    case "help":
      handlers.openHelp();
      return;
    case "project-home":
      openExternalURLForPlatform(REPO_URL, OpenExternalURL).catch(() => state.pushToast("无法打开浏览器", "error"));
      return;
    case "report-problem":
      openExternalURLForPlatform(ISSUES_URL, OpenExternalURL).catch(() => state.pushToast("无法打开浏览器", "error"));
      return;
  }
}

// Wires the native macOS menu bar to the workbench: finishes the menu once,
// runs menu commands and keeps the 显示 menu's checkmarks in step.
export function useMacAppMenu({
  enabled,
  handlers,
  inspectorShown,
  historyShown,
  focusMode,
}: {
  enabled: boolean;
  handlers: MacMenuHandlers;
  inspectorShown: boolean;
  historyShown: boolean;
  focusMode: boolean;
}) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    void prepareMacMenu();
    return EventsOn(MAC_MENU_EVENT, (action: unknown) => {
      if (isMacMenuAction(action)) runMacMenuAction(action, handlersRef.current);
    });
  }, [enabled]);

  useEffect(() => {
    if (enabled) setMacViewMenuState(inspectorShown, historyShown, focusMode);
  }, [enabled, inspectorShown, historyShown, focusMode]);
}
