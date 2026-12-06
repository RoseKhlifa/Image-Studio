// 图生图时要求保持不变的部分（人物、商品、背景……），提交时拼进提示词。
// 只是提示词约束，模型不一定完全照做；要严格不动的区域用蒙版。

export type EditKeepId = "person" | "product" | "background" | "composition" | "style";

export type EditKeepOption = {
  id: EditKeepId;
  // 界面上的名字。
  label: string;
  // 开关下面那行小字，点明这一项管哪些特征。
  hint: string;
  // 拼进提示词的约束句，中英两套措辞。
  zh: string;
  en: string;
};

// 这个顺序就是开关列表和提示词里的顺序。
export const EDIT_KEEP_OPTIONS: readonly EditKeepOption[] = [
  {
    id: "person",
    label: "人物",
    hint: "脸、发型、服装、体型",
    zh: "保持人物不变：脸型、五官、发型、肤色、服装和体型都与原图一致。",
    en: "Keep the person unchanged: same face shape, facial features, hairstyle, skin tone, clothing and body type as the original.",
  },
  {
    id: "product",
    label: "商品",
    hint: "外形、颜色、材质、包装文字",
    zh: "保持商品不变：外形、比例、颜色、材质，以及包装上的文字和 Logo 都与原图一致。",
    en: "Keep the product unchanged: same shape, proportions, color, material, and the exact text and logo on the packaging as the original.",
  },
  {
    id: "background",
    label: "背景",
    hint: "场景、陈设、背景色",
    zh: "保持背景不变：场景、陈设和背景颜色都与原图一致。",
    en: "Keep the background unchanged: same scene, props and background colors as the original.",
  },
  {
    id: "composition",
    label: "构图光线",
    hint: "主体位置、取景、光线阴影",
    zh: "保持构图和光线不变：主体位置、取景范围、视角，以及光线方向、明暗和阴影都与原图一致。",
    en: "Keep the composition and lighting unchanged: same subject placement, framing, camera angle, light direction, brightness and shadows as the original.",
  },
  {
    id: "style",
    label: "画风",
    hint: "风格、笔触、色调",
    zh: "保持画风不变：原图的风格、笔触质感和色调都不要改。",
    en: "Keep the visual style unchanged: same art style, brush or render texture and color grading as the original.",
  },
];

const OPTION_BY_ID = new Map<EditKeepId, EditKeepOption>(EDIT_KEEP_OPTIONS.map((option) => [option.id, option]));
// 提示词里出现汉字就用中文措辞。
const HAN = /[㐀-䶿一-鿿豈-﫿]/;

export function editKeepOption(id: EditKeepId): EditKeepOption | null {
  return OPTION_BY_ID.get(id) ?? null;
}

// 去掉不认识的 id、去重，并按固定顺序排好。存档读回来也走这里。
export function normalizeEditKeep(value: unknown): EditKeepId[] {
  if (!Array.isArray(value)) return [];
  const picked = new Set<string>(value.filter((item): item is string => typeof item === "string"));
  return EDIT_KEEP_OPTIONS.filter((option) => picked.has(option.id)).map((option) => option.id);
}

export function toggleEditKeep(ids: readonly EditKeepId[], id: EditKeepId): EditKeepId[] {
  const current = normalizeEditKeep(ids);
  return normalizeEditKeep(current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
}

export function promptLooksChinese(prompt: string): boolean {
  return HAN.test(prompt);
}

// 会拼到提示词末尾的那几句，设置面板里也照这个显示。
export function editKeepClause(ids: readonly EditKeepId[], chinese: boolean): string {
  const ordered = normalizeEditKeep(ids);
  if (ordered.length === 0) return "";
  return ordered
    .map((id) => {
      const option = OPTION_BY_ID.get(id);
      return option ? (chinese ? option.zh : option.en) : "";
    })
    .join(chinese ? "" : " ");
}

// 摘要标签用，例如「人物·商品 +2」。
export function editKeepSummary(ids: readonly EditKeepId[], max = 2): string {
  const labels = normalizeEditKeep(ids).map((id) => OPTION_BY_ID.get(id)?.label ?? "");
  if (labels.length === 0) return "";
  if (labels.length <= max) return labels.join("·");
  return `${labels.slice(0, max).join("·")} +${labels.length - max}`;
}

// 约束句和提示词之间要不要补标点。
function joiner(base: string, chinese: boolean): string {
  if (chinese) return /[。！？；，、：,.!?;:]$/.test(base) ? "" : "。";
  return /[.!?;:,]$/.test(base) ? " " : ". ";
}

export function applyEditKeep(prompt: string, ids: readonly EditKeepId[], mode: "generate" | "edit"): string {
  // 文生图没有原图可比，拼了反而干扰。
  if (mode !== "edit") return prompt;
  const clause = editKeepClause(ids, promptLooksChinese(prompt));
  if (!clause) return prompt;
  const base = prompt.trimEnd();
  if (!base) return clause;
  return `${base}${joiner(base, promptLooksChinese(prompt))}${clause}`;
}
