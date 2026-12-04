import { createContext, useContext } from "react";

// Ids of the inspector sections the composer's summary chips jump to.
export const INSPECTOR_TARGETS = {
  size: "wb-g-size",
  quality: "wb-g-quality",
  style: "wb-g-style",
  output: "wb-f-output",
  advanced: "wb-f-advanced",
  loop: "wb-f-loop",
  batch: "wb-f-batch",
} as const;

export type InspectorTarget = keyof typeof INSPECTOR_TARGETS;

export type WorkbenchLayout = {
  inspectorOpen: boolean;
  historyOpen: boolean;
  // Focus mode hides both side panes without forgetting their own state.
  focusMode: boolean;
  toggleInspector: () => void;
  toggleHistory: () => void;
  toggleFocusMode: () => void;
  // Shows the inspector, opens the fold if needed, scrolls to the section and
  // flashes it.
  revealInspector: (target: InspectorTarget) => void;
};

export const WorkbenchLayoutContext = createContext<WorkbenchLayout | null>(null);

export function useWorkbenchLayout(): WorkbenchLayout {
  const layout = useContext(WorkbenchLayoutContext);
  if (!layout) throw new Error("useWorkbenchLayout must be used inside WindowsWorkbench");
  return layout;
}

export function flashInspectorSection(target: InspectorTarget) {
  const element = document.getElementById(INSPECTOR_TARGETS[target]);
  if (!element) return;
  if (element instanceof HTMLDetailsElement) element.open = true;
  element.scrollIntoView({ block: "nearest", behavior: "smooth" });
  element.classList.remove("wb-flash");
  // Restart the animation when the same section is flashed twice in a row.
  void element.offsetWidth;
  element.classList.add("wb-flash");
  window.setTimeout(() => element.classList.remove("wb-flash"), 950);
}
