import { useLayoutEffect } from "react";
import { useAgent } from "../../../../state/androidAgent";
import { useStudioStore } from "../../../../state/studioStore";
import { deriveAspectPreset, deriveResolutionPreset } from "../../../../components/panel/sizeCapabilities";
import { useChat } from "../contracts";
import { useParameters } from "./useParameters";
import "./params.css";

function ratioBox(w?: number, h?: number, auto?: boolean) {
  if (auto || !w || !h) return { width: 11, height: 11, borderStyle: "dashed" as const };
  const scale = 12 / Math.max(w, h);
  return {
    width: Math.max(7, Math.round(w * scale)),
    height: Math.max(7, Math.round(h * scale)),
    borderStyle: "solid" as const,
  };
}

export function ParameterChips() {
  const { nav, chat } = useChat();
  const automatic = useAgent((s) => !Object.keys(s.manual).length) && chat.currentMode() === "agent";
  useLayoutEffect(() => {
    if (nav.layer?.kind !== "params" || chat.currentMode() !== "agent") return;
    // A tap on the already-selected preset is still a choice. Track it
    // before the sheet writes any coupled defaults (e.g. ratio with 1K).
    let tappingSize = false;
    function choose(event: MouseEvent) {
      const button = event.target instanceof Element && event.target.closest(".isc-params button");
      if (!button) return;
      const key = button.closest(".isc-ratios")
        ? "ratio"
        : button.closest(".isc-param-quality")
          ? "quality"
          : button.closest(".isc-param-segments")
            ? "resolution"
            : button.closest(".isc-param-count")
              ? "count"
              : button.closest(".isc-param-styles")
                ? "style"
                : null;
      if (!key) return;
      tappingSize = key === "ratio" || key === "resolution";
      queueMicrotask(() => {
        tappingSize = false;
      });
      useAgent.setState((s) => ({ manual: { ...s.manual, [key]: true } }));
    }
    document.addEventListener("click", choose, true);
    const unsubscribe = useStudioStore.subscribe((next, prev) => {
      const manual = { ...useAgent.getState().manual };
      if (next.quality !== prev.quality) manual.quality = true;
      if (next.batchCount !== prev.batchCount) manual.count = true;
      if (next.styleTag !== prev.styleTag) manual.style = true;
      if (next.editAutoAspectResolution !== prev.editAutoAspectResolution) manual.ratio = manual.resolution = true;
      if (!tappingSize && next.size !== prev.size) {
        if (deriveAspectPreset(next.size) !== deriveAspectPreset(prev.size)) manual.ratio = true;
        if (deriveResolutionPreset(next.size) !== deriveResolutionPreset(prev.size)) manual.resolution = true;
        if (!manual.ratio && !manual.resolution) manual.ratio = manual.resolution = true;
      }
      if (
        next.seed !== prev.seed ||
        next.outputFormat !== prev.outputFormat ||
        next.loopGeneration !== prev.loopGeneration
      )
        manual.advanced = true;
      if (Object.keys(manual).length !== Object.keys(useAgent.getState().manual).length)
        useAgent.setState({ manual });
    });
    return () => {
      document.removeEventListener("click", choose, true);
      unsubscribe();
    };
  }, [nav.layer, chat.current]);
  const { sizeLabel, countLabel, advancedCount, aspects, activeAspect, following } = useParameters();
  const current = aspects.find((a) => a.value === activeAspect);
  const box = following
    ? { width: 11, height: 11, borderStyle: "dashed" as const }
    : ratioBox(current?.w, current?.h, current?.auto);
  return (
    <div className="isc-param-chips">
      <button type="button" onClick={() => nav.show({ kind: "params", section: "size" })}>
        <span className="isc-ratio-dot" style={box} aria-hidden="true" />
        {automatic ? "自动 · 由助手决定" : sizeLabel + " · " + countLabel}
      </button>
      {!automatic && advancedCount > 0 && (
        <button type="button" onClick={() => nav.show({ kind: "params", section: "advanced" })}>
          高级 {advancedCount}
        </button>
      )}
    </div>
  );
}
