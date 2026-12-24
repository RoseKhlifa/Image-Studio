import { SlidersHorizontal } from "lucide-react";
import { useChat } from "../contracts";
import { useParameters } from "./useParameters";
import "./params.css";

export function ParameterChips() {
  const { nav } = useChat();
  const { sizeLabel, countLabel, advancedCount } = useParameters();
  return <div className="isc-param-chips">
    <button type="button" onClick={() => nav.show({ kind: "params", section: "size" })}>
      <SlidersHorizontal size={16} />{sizeLabel} · {countLabel}
    </button>
    {advancedCount > 0 && <button type="button" onClick={() => nav.show({ kind: "params", section: "advanced" })}>
      高级 {advancedCount}
    </button>}
  </div>;
}
