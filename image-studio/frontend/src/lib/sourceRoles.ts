// 参考图分工：每张参考图只学一样东西（画风 / 构图 / 光影……），提交时在提示词
// 末尾说清楚，免得模型把参考图里的人和物一起搬过来。
//
// 只是提示词约束，模型不一定完全照做。编号按最终发出去的顺序算：第 1 张是要改的
// 原图，不设分工；标注说明图插进来以后，后面的参考图会往后挪一位。

export type SourceRoleId = "subject" | "style" | "composition" | "lighting" | "object";

export type SourceRoleOption = {
  id: SourceRoleId;
  // 菜单里的名字。
  label: string;
  // 缩略图上那个小标签，要短。
  tag: string;
  // 拼进提示词的说法，接在「第 N 张」后面。
  clause: string;
};

// 这个顺序就是菜单和提示词里的顺序。
export const SOURCE_ROLE_OPTIONS: readonly SourceRoleOption[] = [
  {
    id: "subject",
    label: "保留主体",
    tag: "主体",
    clause: "保留它的主体，人物或物体的外形、五官、配色和细节都要和它一致",
  },
  {
    id: "style",
    label: "只学画风",
    tag: "画风",
    clause: "只学画风、笔触和色调，不要照搬它的人物、物体和构图",
  },
  {
    id: "composition",
    label: "只学构图姿势",
    tag: "构图",
    clause: "只学构图、取景和姿势，不要照搬它的人物长相、配色和画风",
  },
  {
    id: "lighting",
    label: "只学光影配色",
    tag: "光影",
    clause: "只学光影方向、明暗和配色，不要照搬它的人物、物体和构图",
  },
  {
    id: "object",
    label: "提取物体",
    tag: "物体",
    clause: "把它里面的物体取出来用到画面里，不要照搬它的背景、构图和画风",
  },
];

const OPTION_BY_ID = new Map<SourceRoleId, SourceRoleOption>(
  SOURCE_ROLE_OPTIONS.map((option) => [option.id, option]),
);

export function sourceRoleOption(id: SourceRoleId | null | undefined): SourceRoleOption | null {
  return id ? OPTION_BY_ID.get(id) ?? null : null;
}

/** 不认识的值当成没设。存档和旧状态读回来也走这里。 */
export function normalizeSourceRole(value: unknown): SourceRoleId | undefined {
  return typeof value === "string" && OPTION_BY_ID.has(value as SourceRoleId)
    ? (value as SourceRoleId)
    : undefined;
}

export function sourceRoleTag(id: SourceRoleId | null | undefined): string {
  return sourceRoleOption(id)?.tag ?? "";
}

type RoledSource = { role?: SourceRoleId | null };

/**
 * 「参考图分工：第 3 张只学画风……；第 4 张只学构图……。」
 * 第 1 张是要改的原图，设了也不算。一张都没设返回空串。
 */
export function sourceRoleClause(sources: readonly RoledSource[]): string {
  const parts: string[] = [];
  (sources ?? []).forEach((source, index) => {
    // 第 1 张是原图本身，分工只对参考图有意义。
    if (index === 0) return;
    const option = sourceRoleOption(normalizeSourceRole(source?.role));
    if (!option) return;
    parts.push(`第 ${index + 1} 张${option.clause}`);
  });
  if (parts.length === 0) return "";
  return `参考图分工：${parts.join("；")}。`;
}

// 约束句和提示词之间要不要补个句号。
function joiner(base: string): string {
  return /[。！？；，、：,.!?;:]$/.test(base) ? "" : "。";
}

/** 提交时把分工说明接到提示词末尾。文生图没有参考图，不拼。 */
export function applySourceRoles(
  prompt: string,
  sources: readonly RoledSource[],
  mode: "generate" | "edit",
): string {
  if (mode !== "edit") return prompt;
  const clause = sourceRoleClause(sources);
  if (!clause) return prompt;
  const base = (prompt ?? "").trimEnd();
  if (!base) return clause;
  return `${base}${joiner(base)}${clause}`;
}
