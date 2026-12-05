import { useEffect, useState } from "react";
import type React from "react";
import { useStudioStore } from "../../state/studioStore";
import { macTitleBarDoubleClick, useMacTitleBarMetrics } from "./macWindow";

// Clicks on tabs, inputs and buttons inside the drag area must not zoom the
// window when they are double clicked.
function isInteractiveTarget(target: EventTarget | null): boolean {
  const element = target as (EventTarget & { closest?: (selector: string) => Element | null }) | null;
  return typeof element?.closest === "function" && !!element.closest("button, input, a, [role='tab'], [data-no-drag]");
}

// Unified toolbar for the macOS window. The window keeps its own traffic
// lights (TitleBarHiddenInset); this bar leaves room for them, lines its
// content up with them and drags the window like a native title bar.
export function MacTitleBar({ leading, trailing }: { leading?: React.ReactNode; trailing?: React.ReactNode }) {
  const [active, setActive] = useState(() => document.hasFocus());
  useMacTitleBarMetrics(true);

  useEffect(() => {
    const onFocus = () => setActive(true);
    const onBlur = () => setActive(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  return (
    <div className="mac-titlebar" data-active={active} role="group" aria-label="标题栏">
      <div
        className="mac-titlebar-drag"
        onDoubleClick={(event) => {
          if (isInteractiveTarget(event.target)) return;
          macTitleBarDoubleClick();
        }}
      >
        <span className="mac-titlebar-lights" aria-hidden="true" />
        <span className="mac-titlebar-name">Image Studio</span>
        {leading}
      </div>
      {trailing}
    </div>
  );
}

// Full-screen preview keeps only the canvas, like the Windows caption gate.
export function MacTitleBarGate(props: { leading?: React.ReactNode; trailing?: React.ReactNode }) {
  const fullscreen = useStudioStore((state) => state.fullscreen);
  if (fullscreen) return null;
  return <MacTitleBar {...props} />;
}
