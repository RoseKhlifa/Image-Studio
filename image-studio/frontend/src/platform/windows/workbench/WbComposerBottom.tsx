import { useRef } from "react";
import { Sparkles, Square } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { OUTPUT_FORMAT_OPTIONS } from "../../../types/domain";
import { COMPOSE_MODEL_FIELDS, buildComposeModel } from "../../../components/panel/useComposeModel";
import { comparePerProfile, resolveCompareProfiles } from "../../../lib/compareRun";
import {
  parsePromptVariants,
  promptVariantHint,
  promptVariantImageCount,
  promptVariantLimitReason,
} from "../../../lib/promptVariants";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { submitKeyCapLabel } from "../../index";
import { useWorkbenchLayout, type InspectorTarget } from "./workbenchLayout";
import { WbComposerCompare } from "./WbComposerCompare";
import { WbComposerCost } from "./WbComposerCost";
import { WbComposerModel } from "./WbComposerModel";
import { WbComposerQueue, WbComposerQueueAdd } from "./WbComposerQueue";
import { batchSubmitLabel } from "./workbenchBatch";
import { WbWorkflowChips } from "./WbWorkflowChips";
import { useSqueezeToFit } from "./useSqueezeToFit";
import { cx } from "./wbPrimitives";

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
  // 出图中又排着队、提示词里有变量时，窄窗口下右边这串放不下，按 wb-composer.css 里
  // 的五级一点点收，「停止」和生成按钮不会被挤出卡片。
  const barRef = useRef<HTMLDivElement | null>(null);
  useSqueezeToFit(barRef, 5);
  // buildComposeModel reads `prompt` only to decide optimizeReady, which the
  // tools row works out for itself, so this subtree can skip the subscription
  // and stay still while the prompt is being typed.
  const model = buildComposeModel({ ...state, prompt: "" });
  // Flips only when the prompt turns empty or non-empty.
  const listCount = useStudioStore(s => s.promptLists[s.activeWorkspaceId]?.lines.length);
  const hasPrompt = useStudioStore((store) => store.prompt.trim().length > 0) || !!listCount;
  const noUpstream = !state.apiKey.trim() || !state.baseURL.trim();
  // 多渠道对比开着：每个渠道用自己的模型，单渠道的模型切换先收起来。
  const comparing = state.compareEnabled;
  const compareReady = comparing && resolveCompareProfiles(state.profiles, state.compareProfileIds).length >= 2;
  const batchLabel = listCount ? `逐条出图 ${listCount} 条` : comparing ? null : batchSubmitLabel(state);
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
  } else if (!batchLabel && state.batchCount > 1) {
    chips.push({ label: `× ${state.batchCount}`, target: "quality" });
  }
  if (!batchLabel && state.loopGeneration.enabled) chips.push({ label: `循环 ${state.loopGeneration.totalCount} 张`, target: "loop" });

  return (
    <div className="wb-cmp-bottom" ref={barRef}>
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
        {!listCount && <WbComposerChars />}
        {/* 对比和批处理不能用变量，不显示展开后的张数。 */}
        {comparing || batchLabel ? null : <WbComposerVariants batchCount={state.batchCount} />}
        <WbComposerQueue />
        {noUpstream ? null : <WbComposerCost />}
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
            {listCount ? batchLabel : "生成"}
            <kbd>{submitKeyCapLabel}</kbd>
          </button>
        ) : state.isRunning ? (
          <>
            {!listCount && <WbComposerQueueAdd />}
            <button
              type="button"
              className="wb-btn-primary is-running"
              data-tip="停止这次生成"
              onClick={() => void state.cancel()}
            >
              <Square className="wb-sm" />
              停止
            </button>
          </>
        ) : (
          // The tip sits on the wrapper because a disabled button never gets
          // the pointer events the tooltip listens for.
          <span className="wb-cmp-submit" data-tip={hasPrompt ? undefined : "先写提示词"}>
            <button type="button" className="wb-btn-primary" disabled={!hasPrompt} onClick={() => void state.submit()}>
              <Sparkles className="wb-sm" />
              {batchLabel ?? <WbSubmitLabel label={submitLabel} comparing={comparing} batchCount={state.batchCount} />}
              <kbd>{submitKeyCapLabel}</kbd>
            </button>
          </span>
        )}
      </div>
    </div>
  );
}

// 提示词里的变量：只订阅「几组、几种组合」这两个数字，所以打字时这一小块
// 才重画（底栏其余部分不动）。
function usePromptVariantSummary() {
  return useStudioStore(useShallow((store) => {
    const plan = parsePromptVariants(store.prompt);
    return { groupCount: plan.groupCount, comboCount: plan.comboCount, hasVariants: plan.hasVariants };
  }));
}

// 检测到 {A|B|C} 时显示「变量：6 种组合 · 共 6 张」；超限时转成警告色，显示「变量超出
// 上限：40 种组合」。底栏挤的时候先收后半句，再收「变量」，超限时「超出上限」一直留着；
// 完整的话都在提示气泡里。
function WbComposerVariants({ batchCount }: { batchCount: number }) {
  const summary = usePromptVariantSummary();
  if (!summary.hasVariants) return null;
  const over = promptVariantLimitReason(summary, batchCount);
  const hint = promptVariantHint(summary, batchCount);
  return (
    <span
      className={cx("wb-vars", over && "is-over")}
      data-tip={over ?? `${hint}|每种组合各出一轮，结果网格上标着组合`}
      data-tip-long={over ? "" : undefined}
      data-tip-sub={over ? "变量超限" : undefined}
    >
      {over ? (
        <span>
          <span className="wb-vars-k">变量</span>超出上限
          <span className="wb-vars-total">{`：${summary.comboCount} 种组合`}</span>
        </span>
      ) : (
        <span>
          <span className="wb-vars-k">变量：</span>
          {`${summary.comboCount} 种组合`}
          <span className="wb-vars-total">{` · 共 ${promptVariantImageCount(summary, batchCount)} 张`}</span>
        </span>
      )}
    </span>
  );
}

// 生成按钮上的张数：有变量时按展开后的总张数显示。
function WbSubmitLabel({ label, comparing, batchCount }: { label: string; comparing: boolean; batchCount: number }) {
  const summary = usePromptVariantSummary();
  if (comparing || !summary.hasVariants) return <>{label}</>;
  if (promptVariantLimitReason(summary, batchCount)) return <>{label}</>;
  return <>{`${label} ${promptVariantImageCount(summary, batchCount)} 张`}</>;
}

// Its own leaf so a keystroke re-renders the count and nothing around it.
function WbComposerChars() {
  const chars = useStudioStore((store) => [...store.prompt].length);
  return <span className="wb-chars wb-num">{chars} 字</span>;
}
