import { getRuntime } from "../runtime/hostBindings.ts";

export type WindowsWindowControls = {
  WindowMinimise: () => void;
  WindowToggleMaximise: () => void;
  WindowIsMaximised: () => Promise<boolean>;
  Quit: () => void;
};

export function getWindowsWindowControls(): WindowsWindowControls | null {
  const runtime = getRuntime() as Partial<WindowsWindowControls> | null;
  if (!runtime
    || typeof runtime.WindowMinimise !== "function"
    || typeof runtime.WindowToggleMaximise !== "function"
    || typeof runtime.WindowIsMaximised !== "function"
    || typeof runtime.Quit !== "function") return null;
  return runtime as WindowsWindowControls;
}
