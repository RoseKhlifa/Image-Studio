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
  const { nav } = useChat();
  const { sizeLabel, countLabel, advancedCount, aspects, activeAspect, following } = useParameters();
  const current = aspects.find(a => a.value === activeAspect);
  const box = following ? { width: 11, height: 11, borderStyle: "dashed" as const } : ratioBox(current?.w, current?.h, current?.auto);
  return <div className="isc-param-chips">
    <button type="button" onClick={() => nav.show({ kind: "params", section: "size" })}>
      <span className="isc-ratio-dot" style={box} aria-hidden="true" />
      {sizeLabel} · {countLabel}
    </button>
    {advancedCount > 0 && <button type="button" onClick={() => nav.show({ kind: "params", section: "advanced" })}>
      高级 {advancedCount}
    </button>}
  </div>;
}
