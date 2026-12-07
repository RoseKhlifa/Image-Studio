// Shared tokens and controls load before the panel styles, so a panel rule
// wins over a generic one of equal weight (e.g. .wb-prompt over .wb-bare).
import "./workbench.css";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PromptImportDialogState } from "../../../app/hooks/useDesktopPromptImport";
import { registerUIConfirm } from "../../../state/uiConfirm";
import { usePlatform } from "../../context";
import { MacTitleBarGate } from "../../macos/MacTitleBar";
import { useMacAppMenu } from "../../macos/useMacAppMenu";
import { WindowsTitleBarGate } from "../WindowsTitleBarGate";
import { WbCanvasNotices, WbCanvasToolbar, WbCanvasViewport, WbOptionsBar } from "./WbCanvas";
import { WbComposer } from "./WbComposer";
import { WbConfirmHost, wbConfirmWithResult } from "./WbConfirm";
import { WbDialogGates } from "./WbDialogGates";
import { WbHistory } from "./WbHistory";
import { WbInspector } from "./WbInspector";
import { WbStatusBar } from "./WbStatusBar";
import { WbTitleActions, WbWorkspaceTabs } from "./WbTitleBar";
import { useWbTooltip } from "./useWbTooltip";
import { cx, usePersistentFlag } from "./wbPrimitives";
import { flashInspectorSection, WorkbenchLayoutContext, type InspectorTarget, type WorkbenchLayout } from "./workbenchLayout";

const WbFAQDialog = lazy(() => import("./WbFAQDialog").then((module) => ({ default: module.WbFAQDialog })));

// Main window on Windows and macOS: title bar with tabs, parameter inspector,
// canvas column (toolbar, canvas, prompt composer), history, status bar.
// Focus mode hides both side panels and the composer; fullscreen keeps only
// the toolbar and the canvas. Ctrl/⌘+Enter still generates in both
// (useGlobalShortcuts). On macOS the window keeps its traffic lights and the
// native menu bar drives the same commands (useMacAppMenu).
export function WindowsWorkbench({ fullscreen, promptImport }: { fullscreen: boolean; promptImport: PromptImportDialogState }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { platform } = usePlatform();
  const macWindow = platform === "macos";
  const [helpOpen, setHelpOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = usePersistentFlag("image-studio.wb.inspector", true);
  const [historyOpen, setHistoryOpen] = usePersistentFlag("image-studio.wb.history", true);
  const [focusMode, setFocusMode] = useState(false);
  useWbTooltip(rootRef);
  // store 里要先问一句的流程用工作台的确认框。
  useEffect(() => registerUIConfirm((request) => wbConfirmWithResult(request)), []);

  const revealInspector = useCallback((target: InspectorTarget) => {
    setFocusMode(false);
    setInspectorOpen(true);
    // Wait one frame so a freshly mounted inspector exists before scrolling.
    window.requestAnimationFrame(() => flashInspectorSection(target));
  }, [setInspectorOpen]);

  const layout = useMemo<WorkbenchLayout>(() => ({
    inspectorOpen,
    historyOpen,
    focusMode,
    toggleInspector: () => {
      if (focusMode) {
        setFocusMode(false);
        setInspectorOpen(true);
      } else {
        setInspectorOpen(!inspectorOpen);
      }
    },
    toggleHistory: () => {
      if (focusMode) {
        setFocusMode(false);
        setHistoryOpen(true);
      } else {
        setHistoryOpen(!historyOpen);
      }
    },
    toggleFocusMode: () => setFocusMode((value) => !value),
    revealInspector,
  }), [inspectorOpen, historyOpen, focusMode, revealInspector, setInspectorOpen, setHistoryOpen]);

  const showInspector = inspectorOpen && !focusMode && !fullscreen;
  const showHistory = historyOpen && !focusMode && !fullscreen;
  // Unmounted rather than hidden: the prompt box sizes itself to its text
  // when it mounts, which a display:none box cannot measure.
  const showComposer = !focusMode && !fullscreen;

  useMacAppMenu({
    enabled: macWindow,
    handlers: { layout, openHelp: () => setHelpOpen(true) },
    inspectorShown: showInspector,
    historyShown: showHistory,
    focusMode,
  });

  return (
    <WorkbenchLayoutContext.Provider value={layout}>
      <div
        id="wb-root"
        ref={rootRef}
        className={cx("wb", !showInspector && "no-insp", !showHistory && "no-hist", fullscreen && "is-fullscreen")}
      >
        {macWindow
          ? <MacTitleBarGate leading={<WbWorkspaceTabs />} trailing={<WbTitleActions />} />
          : <WindowsTitleBarGate leading={<WbWorkspaceTabs />} trailing={<WbTitleActions />} />}
        {showInspector ? <WbInspector /> : null}
        <section className="wb-center" aria-label="画布">
          <WbCanvasToolbar />
          <WbOptionsBar />
          <WbCanvasNotices />
          <WbCanvasViewport />
          {showComposer ? <WbComposer /> : null}
        </section>
        {showHistory ? <WbHistory /> : null}
        {fullscreen ? null : <WbStatusBar />}
      </div>
      <WbDialogGates promptImport={promptImport} />
      {helpOpen ? (
        <Suspense fallback={null}>
          <WbFAQDialog open onClose={() => setHelpOpen(false)} />
        </Suspense>
      ) : null}
      <WbConfirmHost />
    </WorkbenchLayoutContext.Provider>
  );
}
