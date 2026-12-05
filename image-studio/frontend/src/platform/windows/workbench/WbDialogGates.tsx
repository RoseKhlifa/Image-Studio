import { lazy, Suspense, useEffect, useState } from "react";
import type { PromptImportDialogState } from "../../../app/hooks/useDesktopPromptImport";
import { useStudioStore } from "../../../state/studioStore";
import { WbRawResponseDialog } from "./WbRawResponseDialog";
import { onWbSettingsPageRequest, type WbSettingsPageId } from "./wbSettingsPages";

const WbSettingsDialog = lazy(() => import("./WbSettingsDialog").then((module) => ({ default: module.WbSettingsDialog })));
const WbCustomSizeDialog = lazy(() => import("./WbCustomSizeDialog").then((module) => ({ default: module.WbCustomSizeDialog })));
const WbCustomRatioDialog = lazy(() => import("./WbCustomRatioDialog").then((module) => ({ default: module.WbCustomRatioDialog })));
const WbSavePromptDialog = lazy(() => import("./WbSavePromptDialog").then((module) => ({ default: module.WbSavePromptDialog })));
const WbResultDetailDialog = lazy(() => import("./WbResultDetailDialog").then((module) => ({ default: module.WbResultDetailDialog })));
const WbHistoryTimelineDialog = lazy(() => import("./WbHistoryTimelineDialog").then((module) => ({ default: module.WbHistoryTimelineDialog })));
const WbStarPromptDialog = lazy(() => import("./WbStarPromptDialog").then((module) => ({ default: module.WbStarPromptDialog })));
const WbAppUpdateDialog = lazy(() => import("./WbAppUpdateDialog").then((module) => ({ default: module.WbAppUpdateDialog })));
const WbPromptImportDialog = lazy(() => import("./WbPromptImportDialog").then((module) => ({ default: module.WbPromptImportDialog })));
const WbUpstreamStatsDialog = lazy(() => import("./WbUpstreamStatsDialog").then((module) => ({ default: module.WbUpstreamStatsDialog })));

// Workbench versions of the store-driven dialogs. App.tsx skips the old gates
// (settings, upstream config, custom size and ratio, save prompt, result
// detail, history timeline, star prompt, app update, prompt import) when the
// workbench is on. Each dialog's code loads the first time it opens. The
// upstream stats dialog only exists in the workbench.
export function WbDialogGates({ promptImport }: { promptImport: PromptImportDialogState }) {
  return (
    <>
      <WbSettingsGate />
      <WbCustomSizeGate />
      <WbCustomRatioGate />
      <WbStoreGate when={(state) => state.savePromptRequest !== null}>
        <WbSavePromptDialog />
      </WbStoreGate>
      <WbStoreGate when={(state) => state.resultDetail !== null}>
        <WbResultDetailDialog />
      </WbStoreGate>
      <WbStoreGate when={(state) => state.historyTimelineOpen}>
        <WbHistoryTimelineDialog />
      </WbStoreGate>
      <WbStoreGate when={(state) => state.upstreamStatsOpen}>
        <WbUpstreamStatsDialog />
      </WbStoreGate>
      <WbStoreGate when={(state) => state.starPromptOpen}>
        <WbStarPromptDialog />
      </WbStoreGate>
      <WbStoreGate when={(state) => state.appUpdateModalOpen && state.appUpdate !== null}>
        <WbAppUpdateDialog />
      </WbStoreGate>
      <WbRawErrorGate />
      {promptImport.open ? (
        <Suspense fallback={null}>
          <WbPromptImportDialog dialog={promptImport} />
        </Suspense>
      ) : null}
    </>
  );
}

type StudioState = ReturnType<typeof useStudioStore.getState>;

// The raw text behind a friendly error toast (the connection test's
// 「原始报错」).
function WbRawErrorGate() {
  const view = useStudioStore((state) => state.rawErrorView);
  const close = useStudioStore((state) => state.closeRawError);
  if (!view) return null;
  return <WbRawResponseDialog text={view.text} path={view.path} onClose={close} />;
}

// Mounts its child only while the store condition holds.
function WbStoreGate({ when, children }: { when: (state: StudioState) => boolean; children: React.ReactNode }) {
  const open = useStudioStore(when);
  if (!open) return null;
  return <Suspense fallback={null}>{children}</Suspense>;
}

// The store keeps two flags from the old UI, settingsOpen and
// upstreamModalOpen. The workbench shows one settings dialog for both and
// lands on the upstream page when that was asked for, or when nothing is
// configured yet (first launch). A page asked for by name (openWbSettingsPage)
// wins over both. Otherwise it reopens on the last page.
function WbSettingsGate() {
  const settingsOpen = useStudioStore((state) => state.settingsOpen);
  const upstreamOpen = useStudioStore((state) => state.upstreamModalOpen);
  const needsUpstream = useStudioStore((state) => !state.activeProfileId || !state.apiKey.trim() || !state.baseURL.trim());
  const open = settingsOpen || upstreamOpen;
  const [page, setPage] = useState<WbSettingsPageId>("upstream");
  const [requested, setRequested] = useState(false);
  const [seen, setSeen] = useState({ open: false, upstream: false });

  useEffect(() => onWbSettingsPageRequest((next) => {
    const state = useStudioStore.getState();
    setPage(next);
    if (state.settingsOpen || state.upstreamModalOpen) return;
    setRequested(true);
    state.openSettings();
  }), []);

  if (seen.open !== open || seen.upstream !== upstreamOpen) {
    setSeen({ open, upstream: upstreamOpen });
    if (open && !seen.open && requested) setRequested(false);
    else if ((upstreamOpen && !seen.upstream) || (open && !seen.open && needsUpstream)) setPage("upstream");
  }

  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <WbSettingsDialog page={page} onPageChange={setPage} onClose={closeWbSettings} />
    </Suspense>
  );
}

function closeWbSettings() {
  const state = useStudioStore.getState();
  if (state.upstreamModalOpen) state.closeUpstreamConfig();
  useStudioStore.getState().closeSettings();
}

function WbCustomSizeGate() {
  const open = useStudioStore((state) => state.customSizeModalOpen);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <WbCustomSizeDialog />
    </Suspense>
  );
}

function WbCustomRatioGate() {
  const open = useStudioStore((state) => state.customAspectRatioModalOpen);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <WbCustomRatioDialog />
    </Suspense>
  );
}
