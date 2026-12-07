// 提示词变量 {A|B|C}：一条提示词里写几组候选，提交时按笛卡尔积展开成多条，
// 每条各出「张数」张。用户会把整段 JSON 提示词粘进输入框，所以不符合语法的
// 花括号必须原样保留——这里的语法故意收得很窄。
//
// 这里只放纯函数：提交流程、输入框的提示和画布网格上的组合角标都用它。

// 一组 = "{" + 至少两个选项(用 | 分隔,去掉首尾空白后非空) + "}"，
// 组内不能出现 {、}、" 和换行。
const GROUP_SOURCE = '\\{([^{}"\\n\\r]*)\\}';

// 最多 6 组；组合数和总张数都不超过 32，再多就不是「试几个方向」而是误操作了。
export const PROMPT_VARIANT_MAX_GROUPS = 6;
export const PROMPT_VARIANT_MAX_COMBOS = 32;
export const PROMPT_VARIANT_MAX_IMAGES = 32;

export type PromptVariantGroup = {
  // 这一组在原提示词里占的区间（end 不含）。
  start: number;
  end: number;
  options: string[];
};

export type PromptVariantPlan = {
  groups: PromptVariantGroup[];
  // 组数和组合数。界面上只订阅这几个数字，不订阅整份 groups（打字时才不会
  // 每敲一下都重渲染整条底栏）。
  groupCount: number;
  // 组合数；没有变量时是 1。
  comboCount: number;
  hasVariants: boolean;
};

// 算张数、查上限、拼提示文案只需要这几个数字；整份 plan 也满足这个形状。
export type PromptVariantSummary = {
  groupCount: number;
  comboCount: number;
  hasVariants: boolean;
};

export type PromptVariant = {
  prompt: string;
  // 选中的选项，用 " · " 连起来；没有变量时是空串。
  label: string;
};

// 一组里的选项。不满足语法就返回 null，这段花括号当普通文字。
function groupOptions(content: string): string[] | null {
  if (!content.includes("|")) return null;
  const parts = content.split("|").map((part) => part.trim());
  // 至少两个，且每个都不能是空的（"{a|}"、"{|}" 都不算变量）。
  if (parts.length < 2) return null;
  if (parts.some((part) => part.length === 0)) return null;
  return parts;
}

/** 扫出提示词里所有合法的变量组，按出现顺序排列。 */
export function parsePromptVariants(prompt: string): PromptVariantPlan {
  const text = String(prompt ?? "");
  const groups: PromptVariantGroup[] = [];
  // 每次新建：带 g 的正则有 lastIndex，共用一个实例会互相串。
  const pattern = new RegExp(GROUP_SOURCE, "g");
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null) {
    const options = groupOptions(match[1]);
    if (options) {
      groups.push({ start: match.index, end: match.index + match[0].length, options });
    }
    match = pattern.exec(text);
  }
  let comboCount = 1;
  for (const group of groups) comboCount *= group.options.length;
  return { groups, groupCount: groups.length, comboCount, hasVariants: groups.length > 0 };
}

/** 这次要出的总张数：组合数 × 每种组合的张数。 */
export function promptVariantImageCount(plan: PromptVariantSummary, batchCount: number): number {
  const per = Math.max(1, Math.floor(Number(batchCount)) || 1);
  return plan.comboCount * per;
}

/** 超限的原因；能发就返回 null。 */
export function promptVariantLimitReason(plan: PromptVariantSummary, batchCount: number): string | null {
  if (!plan.hasVariants) return null;
  if (plan.groupCount > PROMPT_VARIANT_MAX_GROUPS) {
    return `提示词变量最多 ${PROMPT_VARIANT_MAX_GROUPS} 组，现在有 ${plan.groupCount} 组。先去掉几组再出图。`;
  }
  if (plan.comboCount > PROMPT_VARIANT_MAX_COMBOS) {
    return `提示词变量一共 ${plan.comboCount} 种组合，最多 ${PROMPT_VARIANT_MAX_COMBOS} 种。先减少几个选项再出图。`;
  }
  const total = promptVariantImageCount(plan, batchCount);
  if (total > PROMPT_VARIANT_MAX_IMAGES) {
    return `${plan.comboCount} 种组合各出 ${Math.max(1, Math.floor(Number(batchCount)) || 1)} 张一共 ${total} 张，最多 ${PROMPT_VARIANT_MAX_IMAGES} 张。把「张数」改小，或者减少选项。`;
  }
  return null;
}

/** 不能和这几个功能同时用；能发就返回 null。 */
export function promptVariantConflictReason(input: {
  compare: boolean;
  loop: boolean;
  batchProcess: boolean;
}): string | null {
  if (input.compare) return "提示词变量不能和多渠道对比同时用，先关掉其中一个。";
  if (input.loop) return "提示词变量不能和循环出图同时用，先关掉其中一个。";
  if (input.batchProcess) return "提示词变量不能和批量目录处理同时用，先关掉其中一个。";
  return null;
}

function buildVariant(text: string, groups: readonly PromptVariantGroup[], picks: readonly number[]): PromptVariant {
  let out = "";
  let cursor = 0;
  const chosen: string[] = [];
  groups.forEach((group, index) => {
    const option = group.options[picks[index]];
    out += text.slice(cursor, group.start) + option;
    cursor = group.end;
    chosen.push(option);
  });
  out += text.slice(cursor);
  return { prompt: out, label: chosen.join(" · ") };
}

/**
 * 展开成每种组合一条提示词。顺序稳定：第一组在最外层，最后一组变得最快，
 * 和从左往右读提示词的顺序一致。没有变量时返回原提示词一条。
 */
export function expandPromptVariants(prompt: string, plan?: PromptVariantPlan): PromptVariant[] {
  const text = String(prompt ?? "");
  const resolved = plan ?? parsePromptVariants(text);
  if (resolved.groups.length === 0) return [{ prompt: text, label: "" }];
  const out: PromptVariant[] = [];
  const picks = resolved.groups.map(() => 0);
  for (;;) {
    out.push(buildVariant(text, resolved.groups, picks));
    // 进位：从最后一组开始加一，满了就归零再往前进。
    let cursor = resolved.groups.length - 1;
    while (cursor >= 0) {
      picks[cursor] += 1;
      if (picks[cursor] < resolved.groups[cursor].options.length) break;
      picks[cursor] = 0;
      cursor -= 1;
    }
    if (cursor < 0) break;
  }
  return out;
}

/** 输入框上的小提示；没有变量时返回 null。 */
export function promptVariantHint(plan: PromptVariantSummary, batchCount: number): string | null {
  if (!plan.hasVariants) return null;
  return `变量：${plan.comboCount} 种组合 · 共 ${promptVariantImageCount(plan, batchCount)} 张`;
}

/** 「这次会按 3 种组合各出 2 张，共 6 张。」确认框里用。 */
export function promptVariantPlanSentence(plan: PromptVariantSummary, batchCount: number): string {
  const per = Math.max(1, Math.floor(Number(batchCount)) || 1);
  return `这次会按 ${plan.comboCount} 种组合各出 ${per} 张，共 ${promptVariantImageCount(plan, batchCount)} 张。`;
}

/** 发之前问一句的那行话。 */
export function promptVariantConfirmTitle(plan: PromptVariantSummary, batchCount: number): string {
  return `${promptVariantPlanSentence(plan, batchCount)}继续？`;
}

// 画布网格上每个格子是哪种组合。格子序号 = 组合序号 × 每种组合的张数 + 第几张。
export type RunSlotVariants = { labels: Record<number, string> };

export function variantSlotIndex(variantIndex: number, round: number, perVariant: number): number {
  return variantIndex * Math.max(1, perVariant) + round;
}

export function buildRunSlotVariants(variants: readonly PromptVariant[], perVariant: number): RunSlotVariants {
  const labels: Record<number, string> = {};
  const per = Math.max(1, Math.floor(Number(perVariant)) || 1);
  variants.forEach((variant, index) => {
    for (let round = 0; round < per; round++) {
      labels[variantSlotIndex(index, round, per)] = variant.label;
    }
  });
  return { labels };
}

// 光标处插入一组空变量。返回新提示词和插入后光标应该落在哪（两个竖线之间）。
export const PROMPT_VARIANT_TEMPLATE = "{|}";

export function insertPromptVariantTemplate(
  prompt: string,
  selectionStart: number,
  selectionEnd: number,
): { prompt: string; cursor: number } {
  const text = String(prompt ?? "");
  const start = Math.max(0, Math.min(text.length, Math.floor(selectionStart)));
  const end = Math.max(start, Math.min(text.length, Math.floor(selectionEnd)));
  // 选中了一段就把它当第一个选项：「红色」→「{红色|}」。
  const picked = text.slice(start, end).trim();
  const body = picked ? `{${picked}|}` : PROMPT_VARIANT_TEMPLATE;
  return {
    prompt: `${text.slice(0, start)}${body}${text.slice(end)}`,
    // 光标停在 | 后面，接着打第二个选项。
    cursor: start + body.length - 1,
  };
}
