import { usePlatform } from "../context";
import { useStudioStore } from "../../state/studioStore";
import { getWindowsWindowControls } from "./windowControls";
import { WindowsTitleBar } from "./WindowsTitleBar";

export function WindowsTitleBarGate() {
  const { isWindows } = usePlatform();
  const fullscreen = useStudioStore((state) => state.fullscreen);
  if (!isWindows || fullscreen) return null;
  const controls = getWindowsWindowControls();
  return controls ? <WindowsTitleBar controls={controls} /> : null;
}
