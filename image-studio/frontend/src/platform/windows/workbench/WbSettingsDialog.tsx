import { WbDialog } from "./WbDialog";
import { WbUpstreamPage } from "./WbUpstreamPage";
import type { WbSettingsPageId } from "./wbSettingsPages";

export type WbSettingsDialogProps = {
  page: WbSettingsPageId;
  onPageChange: (page: WbSettingsPageId) => void;
  onClose: () => void;
};

// Placeholder until the full settings dialog lands.
export function WbSettingsDialog({ page, onClose }: WbSettingsDialogProps) {
  return (
    <WbDialog open onClose={onClose} title="设置" width={900} height={640} surface="window">
      {page === "upstream" ? <WbUpstreamPage onClose={onClose} /> : null}
    </WbDialog>
  );
}
