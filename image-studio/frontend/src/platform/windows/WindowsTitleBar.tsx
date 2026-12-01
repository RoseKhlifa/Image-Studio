import { useEffect, useState } from "react";
import logo from "../../assets/logo.svg";
import type { WindowsWindowControls } from "./windowControls";
import "./windows-titlebar.css";

export function WindowsTitleBar({ controls }: { controls: WindowsWindowControls }) {
  const [maximised, setMaximised] = useState(false);
  const [active, setActive] = useState(() => document.hasFocus());

  useEffect(() => {
    let disposed = false;
    let query = 0;
    const refresh = () => {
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
    <div className="windows-titlebar" data-active={active} role="group" aria-label="窗口控制">
      <div className="windows-titlebar-drag" onDoubleClick={() => controls.WindowToggleMaximise()}>
        <img src={logo} alt="" draggable={false} />
        <span>Image Studio</span>
      </div>
      <div className="windows-titlebar-buttons">
        <button type="button" aria-label="最小化" title="最小化" onClick={() => controls.WindowMinimise()}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6.5h10" /></svg>
        </button>
        <button type="button" aria-label={maximised ? "还原窗口" : "最大化"} title={maximised ? "还原窗口" : "最大化"} onClick={() => controls.WindowToggleMaximise()}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            {maximised ? <path d="M3.5 3.5v-2h7v7h-2M1.5 3.5h7v7h-7z" /> : <path d="M1.5 1.5h9v9h-9z" />}
          </svg>
        </button>
        <button type="button" className="windows-titlebar-close" aria-label="关闭窗口" title="关闭窗口" onClick={() => controls.Quit()}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m1 1 10 10M11 1 1 11" /></svg>
        </button>
      </div>
    </div>
  );
}
