import type React from "react";
import { usePlatform } from "../context";
import { useStudioStore } from "../../state/studioStore";
import { getWindowsWindowControls } from "./windowControls";
import { WindowsTitleBar } from "./WindowsTitleBar";

// The caption buttons appear only inside the desktop app; a browser preview
// still gets the bar so the tabs and the leading/trailing content stay usable.
export function WindowsTitleBarGate({
  leading,
  trailing,
}: {
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
} = {}) {
  const { isWindows } = usePlatform();
  const fullscreen = useStudioStore((state) => state.fullscreen);
  if (!isWindows || fullscreen) return null;
  return <WindowsTitleBar controls={getWindowsWindowControls()} leading={leading} trailing={trailing} />;
}
