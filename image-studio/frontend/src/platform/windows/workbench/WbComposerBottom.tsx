import { Sparkles, Square } from "lucide-react";
import { OUTPUT_FORMAT_OPTIONS } from "../../../types/domain";
import { COMPOSE_MODEL_FIELDS, buildComposeModel } from "../../../components/panel/useComposeModel";
import { comparePerProfile, resolveCompareProfiles } from "../../../lib/compareRun";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { submitKeyCapLabel } from "../../index";
import { useWorkbenchLayout, type InspectorTarget } from "./workbenchLayout";
import { WbComposerCompare } from "./WbComposerCompare";
import { WbComposerModel } from "./WbComposerModel";
import { WbWorkflowChips } from "./WbWorkflowChips";

type SummaryField = Exclude<(typeof COMPOSE_MODEL_FIELDS)[number], "prompt">;

type BottomField = SummaryField | "batchCount" | "apiKey" | "baseURL" | "isRunning" | "submit" | "cancel" | "openUpstreamConfig"
  | "compareEnabled" | "compareProfileIds" | "profiles";

// Everything the summary chips and the submit button read. `prompt` is left
// out on purpose: see buildComposeModel below.
const BOTTOM_FIELDS: ReadonlyArray<BottomField> = [
  ...COMPOSE_MODEL_FIELDS.filter((key): key is SummaryField => key !== "prompt"),
  "batchCount", "apiKey", "baseURL", "isRunning", "submit", "cancel", "openUpstreamConfig",
  "compareEnabled", "compareProfileIds", "profiles",
];

// Summary chips that jump into the inspector, the character count, the model
// switcher and the submit button.
export function WbComposerBottom() {
  const state = useStudioFields(BOTTOM_FIELDS);
  const layout = useWorkbenchLayout();
  // buildComposeModel reads `prompt` only to decide optimizeReady, which the
  // tools row works out for itself, so this subtree can skip the subscription
  // and stay still while the prompt is being typed.
  const model = buildComposeModel({ ...state, prompt: "" });
  // Flips only when the prompt turns empty or non-empty.
  const hasPrompt = useStudioStore((store) => store.prompt.trim().length > 0);
  const noUpstream = !state.apiKey.trim() || !state.baseURL.trim();
  // 多渠道对比开着：每个渠道用自己的模型，单渠道的模型切换先收起来。
  const comparing = state.compareEnabled;
  const compareReady = comparing && resolveCompareProfiles(state.profiles, state.compareProfileIds).length >= 2;
  const submitLabel = comparing ? (state.mode === "edit" ? "对比编辑" : "对比生成") : model.submitLabel;

  const chips: Array<{ label: string; target: InspectorTarget }> = [
    { label: `${model.activeAspectLabel} · ${model.activeResolutionLabel}`, target: "size" },
    { label: model.activeQualityLabel, target: "quality" },
  ];
  if (state.styleTag) chips.push({ label: model.activeStyleLabel, target: "style" });
  if (state.outputFormat !== "png") {
    const format = OUTPUT_FORMAT_OPTIONS.find((item) => item.value === state.outputFormat);
    chips.push({ label: format?.label ?? state.outputFormat.toUpperCase(), target: "output" });
  }
  if (comparing) {
    if (state.batchCount > 1) chips.push({ label: `每个渠道 × ${comparePerProfile(state.batchCount)}`, target: "quality" });
  } else if (state.batchCount > 1) {
    chips.push({ label: `× ${state.batchCount}`, target: "quality" });
  }
  if (state.loopGeneration.enabled) chips.push({ label: `循环 ${state.loopGeneration.totalCount} 张`, target: "loop" });

  return (
    <div className="wb-cmp-bottom">
      <div className="wb-sums">
        {chips.map((chip) => (
          <button
            key={`${chip.target}:${chip.label}`}
            type="button"
            className="wb-sum"
            data-tip="在左边参数里修改"
            onClick={() => layout.revealInspector(chip.target)}
          >
            {chip.label}
          </button>
        ))}
        <WbWorkflowChips />
      </div>
      <div className="wb-cmp-go">
        <WbComposerChars />
        {noUpstream ? null : <WbComposerCompare />}
        {noUpstream || compareReady ? null : <WbComposerModel running={state.isRunning} />}
        {noUpstream ? (
          <button
            type="button"
            className="wb-btn-primary is-blocked"
            data-tip="还没有可用的上游|点这里配置"
            onClick={() => state.openUpstreamConfig("app")}
          >
            <Sparkles className="wb-sm" />
            生成
            <kbd>{submitKeyCapLabel}</kbd>
          </button>
        ) : state.isRunning ? (
          <button
            type="button"
            className="wb-btn-primary is-running"
            data-tip="停止这次生成"
            onClick={() => void state.cancel()}
          >
            <Square className="wb-sm" />
            停止
          </button>
        ) : (
          // The tip sits on the wrapper because a disabled button never gets
          // the pointer events the tooltip listens for.
          <span className="wb-cmp-submit" data-tip={hasPrompt ? undefined : "先写提示词"}>
            <button type="button" className="wb-btn-primary" disabled={!hasPrompt} onClick={() => void state.submit()}>
              <Sparkles className="wb-sm" />
              {submitLabel}
              <kbd>{submitKeyCapLabel}</kbd>
            </button>
          </span>
        )}
      </div>
    </div>
  );
}

// Its own leaf so a keystroke re-renders the count and nothing around it.
function WbComposerChars() {
  const chars = useStudioStore((store) => [...store.prompt].length);
  return <span className="wb-chars wb-num">{chars} 字</span>;
}
