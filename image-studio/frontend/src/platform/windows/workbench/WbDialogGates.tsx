import { lazy, Suspense, useState } from "react";
import { useStudioStore } from "../../../state/studioStore";
import type { WbSettingsPageId } from "./wbSettingsPages";

const WbSettingsDialog = lazy(() => import("./WbSettingsDialog").then((module) => ({ default: module.WbSettingsDialog })));
const WbCustomSizeDialog = lazy(() => import("./WbCustomSizeDialog").then((module) => ({ default: module.WbCustomSizeDialog })));
const WbCustomRatioDialog = lazy(() => import("./WbCustomRatioDialog").then((module) => ({ default: module.WbCustomRatioDialog })));

// Workbench versions of the store-driven dialogs. App.tsx skips the old gates
// (settings, upstream config, custom size, custom ratio) when the workbench
// is on.
export function WbDialogGates() {
  return (
    <>
      <WbSettingsGate />
      <WbCustomSizeGate />
      <WbCustomRatioGate />
    </>
  );
}

// The store keeps two flags from the old UI, settingsOpen and
// upstreamModalOpen. The workbench shows one settings dialog for both and
// lands on the upstream page when that was asked for, or when nothing is
// configured yet (first launch). Otherwise it reopens on the last page.
function WbSettingsGate() {
  const settingsOpen = useStudioStore((state) => state.settingsOpen);
  const upstreamOpen = useStudioStore((state) => state.upstreamModalOpen);
  const needsUpstream = useStudioStore((state) => !state.activeProfileId || !state.apiKey.trim() || !state.baseURL.trim());
  const open = settingsOpen || upstreamOpen;
  const [page, setPage] = useState<WbSettingsPageId>("upstream");
  const [seen, setSeen] = useState({ open: false, upstream: false });

  if (seen.open !== open || seen.upstream !== upstreamOpen) {
    setSeen({ open, upstream: upstreamOpen });
    if ((upstreamOpen && !seen.upstream) || (open && !seen.open && needsUpstream)) setPage("upstream");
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
