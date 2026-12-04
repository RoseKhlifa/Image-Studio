// Shared tokens and controls load before the panel styles, so a panel rule
// wins over a generic one of equal weight (e.g. .wb-prompt over .wb-bare).
import "./workbench.css";
import { useCallback, useMemo, useRef, useState } from "react";
import type { PromptImportDialogState } from "../../../app/hooks/useDesktopPromptImport";
import { WindowsTitleBarGate } from "../WindowsTitleBarGate";
import { WbCanvasNotices, WbCanvasToolbar, WbCanvasViewport, WbOptionsBar } from "./WbCanvas";
import { WbComposer } from "./WbComposer";
import { WbConfirmHost } from "./WbConfirm";
import { WbDialogGates } from "./WbDialogGates";
import { WbHistory } from "./WbHistory";
import { WbInspector } from "./WbInspector";
import { WbStatusBar } from "./WbStatusBar";
import { WbTitleActions, WbWorkspaceTabs } from "./WbTitleBar";
import { useWbTooltip } from "./useWbTooltip";
import { cx, usePersistentFlag } from "./wbPrimitives";
import { flashInspectorSection, WorkbenchLayoutContext, type InspectorTarget, type WorkbenchLayout } from "./workbenchLayout";

// Windows main window: caption with tabs, parameter inspector, canvas column
// (toolbar, canvas, prompt composer), history, status bar. Focus mode hides
// both side panels and the composer; fullscreen keeps only the toolbar and
// the canvas. Ctrl+Enter still generates in both (useGlobalShortcuts).
export function WindowsWorkbench({ fullscreen, promptImport }: { fullscreen: boolean; promptImport: PromptImportDialogState }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [inspectorOpen, setInspectorOpen] = usePersistentFlag("image-studio.wb.inspector", true);
  const [historyOpen, setHistoryOpen] = usePersistentFlag("image-studio.wb.history", true);
  const [focusMode, setFocusMode] = useState(false);
  useWbTooltip(rootRef);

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

  return (
    <WorkbenchLayoutContext.Provider value={layout}>
      <div
        id="wb-root"
        ref={rootRef}
        className={cx("wb", !showInspector && "no-insp", !showHistory && "no-hist", fullscreen && "is-fullscreen")}
      >
        <WindowsTitleBarGate leading={<WbWorkspaceTabs />} trailing={<WbTitleActions />} />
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
      <WbConfirmHost />
    </WorkbenchLayoutContext.Provider>
  );
}
