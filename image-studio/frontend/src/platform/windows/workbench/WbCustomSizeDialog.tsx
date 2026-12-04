import { useStudioStore } from "../../../state/studioStore";
import { WbDialog } from "./WbDialog";

// Placeholder until the custom size dialog lands. Mounted by WbDialogGates
// while customSizeModalOpen is true.
export function WbCustomSizeDialog() {
  const close = useStudioStore((state) => state.closeCustomSizeModal);
  return <WbDialog open onClose={close} title="精确尺寸" />;
}
