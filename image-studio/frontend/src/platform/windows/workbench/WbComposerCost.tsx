import { parsePromptVariants } from "../../../lib/promptVariants";
import { useEffect, useMemo, useState } from "react";
import { formatMoney, loadUpstreamPricing, onUpstreamPricingChanged } from "../../../lib/upstreamPricing";
import { estimateCurrentRunCost } from "../../../state/runSpendGuard";
import { useStudioStore } from "../../../state/studioStore";
import { plannedRunImageCount } from "../../../state/submitInput";
import { useStudioFields } from "../../../state/useStudioFields";
import type { StudioState } from "../../../state/studioStore.types";
import "./wb-spend.css";

// 生成按钮旁边的「3 张 · 约 ¥0.60」：按上游单价估算这次要花多少。
// 当前渠道在这次的尺寸档位上没填单价就什么都不显示——估不准不如不说。
// 多渠道对比的花费在它自己的面板里显示，这里让位。
const COST_FIELDS = [
  "profiles", "activeProfileId", "compareEnabled", "compareProfileIds", "batchCount",
  "mode", "editSourceMode", "batchProcess", "size", "editAutoAspectResolution", "customAspectRatios",
] as const satisfies ReadonlyArray<keyof StudioState>;

export function WbComposerCost() {
  const state = useStudioFields(COST_FIELDS);
  // 张数和提交时同一套算法（含提示词变量的组合数）。只订阅算出来的这个数，打字时
  // 张数不变就不重画。
  const lines = useStudioStore(store => store.promptLists[store.activeWorkspaceId]?.lines);
  const combinations = useMemo(() => lines?.reduce((n, line) => n + parsePromptVariants(line).comboCount, 0), [lines]);
  const images = useStudioStore(store => combinations ? combinations * store.batchCount : plannedRunImageCount(store));
  const [pricing, setPricing] = useState(() => loadUpstreamPricing());
  // 单价是在上游统计的弹窗里改的，改完这里要跟着变。
  useEffect(() => onUpstreamPricingChanged(() => setPricing(loadUpstreamPricing())), []);

  if (state.compareEnabled) return null;
  const estimate = estimateCurrentRunCost(state, { images, pricing });
  if (!estimate || estimate.images < 1) return null;
  return (
    <span
      className="wb-cost"
      data-tip={`约 ${formatMoney(estimate.amount, estimate.currency)}|按上游单价估算 ${estimate.images} 张的花费，失败的请求不计费`}
    >
      <span>{estimate.images} 张 ·</span>
      <b>约 {formatMoney(estimate.amount, estimate.currency)}</b>
    </span>
  );
}
