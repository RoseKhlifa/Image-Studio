import { expandPromptVariants, parsePromptVariants, promptVariantLimitReason } from "../lib/promptVariants";
import { PROMPT_LIMIT } from "../lib/promptFile";
import { batchProcessEnabledFor, type SubmitInput } from "./submitInput";

export interface PromptList {
  name: string;
  lines: string[];
  failed: number[];
  total?: number;
  completed: number;
}

export function planPromptList(input: SubmitInput, list: PromptList, retry: boolean) {
  if (input.loopGeneration.enabled) throw new Error("提示词列表不能和循环出图同时用，请先关闭循环出图。");
  if (input.compareEnabled) throw new Error("提示词列表不能和对比出图同时用，请先关闭对比出图。");
  if (batchProcessEnabledFor(input)) throw new Error("提示词列表不能和批处理同时用，请先退出批处理。");
  const indices = retry ? list.failed : list.lines.map((_, i) => i);
  if (!indices.length || indices.length > PROMPT_LIMIT) throw new Error("请导入 1 到 500 条提示词。");
  const plans = indices.map(index => parsePromptVariants(list.lines[index]));
  const summary = {
    hasVariants: plans.some(plan => plan.hasVariants),
    groupCount: Math.max(...plans.map(plan => plan.groupCount)),
    comboCount: plans.reduce((sum, plan) => sum + plan.comboCount, 0),
  };
  const reason = promptVariantLimitReason(summary, input.batchCount);
  if (reason) throw new Error(reason);
  const rows = indices.flatMap((index, i) => {
    const text = list.lines[index];
    const variants = plans[i].hasVariants ? expandPromptVariants(text, plans[i]) : [{ prompt: text }];
    return variants.map(({ prompt }) => ({ index, prompt }));
  });
  return { rows, lines: indices.map(i => list.lines[i]), hasVariants: summary.hasVariants };
}
