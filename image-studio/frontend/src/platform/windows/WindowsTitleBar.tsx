import { useEffect, useState } from "react";
import type React from "react";
import logo from "../../assets/logo.svg";
import type { WindowsWindowControls } from "./windowControls";
import "./windows-titlebar.css";

// Clicks on tabs, inputs and buttons inside the drag area must not toggle the
// window size when they are double clicked.
function isInteractiveTarget(target: EventTarget | null): boolean {
  const element = target as (EventTarget & { closest?: (selector: string) => Element | null }) | null;
  return typeof element?.closest === "function" && !!element.closest("button, input, a, [role='tab'], [data-no-drag]");
}

export function WindowsTitleBar({
  controls,
  leading,
  trailing,
}: {
  controls: WindowsWindowControls | null;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  const [maximised, setMaximised] = useState(false);
  const [active, setActive] = useState(() => document.hasFocus());

  useEffect(() => {
    let disposed = false;
    let query = 0;
    const refresh = () => {
      if (!controls) return;
      const currentQuery = ++query;
      void controls.WindowIsMaximised().then((value) => {
        if (!disposed && query === currentQuery) setMaximised(value);
      }).catch(() => undefined);
    };
    const onFocus = () => { setActive(true); refresh(); };
    const onBlur = () => setActive(false);
    refresh();
    window.addEventListener("resize", refresh);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      disposed = true;
      window.removeEventListener("resize", refresh);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, [controls]);

  return (
    <div className="windows-titlebar" data-active={active} role="group" aria-label="标题栏">
      <div
        className="windows-titlebar-drag"
        onDoubleClick={(event) => {
          if (!controls || isInteractiveTarget(event?.target ?? null)) return;
          controls.WindowToggleMaximise();
        }}
      >
        <img className="windows-titlebar-logo" src={logo} alt="" draggable={false} />
        <span className="windows-titlebar-name">Image Studio</span>
        {leading}
      </div>
      {trailing}
      {controls ? (
        <div className="windows-titlebar-buttons">
          <button type="button" aria-label="最小化" title="最小化" onClick={() => controls.WindowMinimise()}>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5.5h10" /></svg>
          </button>
          <button type="button" aria-label={maximised ? "还原窗口" : "最大化"} title={maximised ? "还原窗口" : "最大化"} onClick={() => controls.WindowToggleMaximise()}>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              {maximised
                ? <path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" />
                : <rect x=".5" y=".5" width="9" height="9" rx="1" />}
            </svg>
          </button>
          <button type="button" className="windows-titlebar-close" aria-label="关闭窗口" title="关闭窗口" onClick={() => controls.Quit()}>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M.5.5l9 9M9.5.5l-9 9" /></svg>
          </button>
        </div>
      ) : null}
    </div>
  );
}
