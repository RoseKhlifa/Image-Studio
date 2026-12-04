import { useStudioStore } from "../../../state/studioStore";
import { WbDialog } from "./WbDialog";

// Placeholder until the custom ratio dialog lands. Mounted by WbDialogGates
// while customAspectRatioModalOpen is true.
export function WbCustomRatioDialog() {
  const close = useStudioStore((state) => state.closeCustomAspectRatioModal);
  return <WbDialog open onClose={close} title="自定义比例" />;
}
