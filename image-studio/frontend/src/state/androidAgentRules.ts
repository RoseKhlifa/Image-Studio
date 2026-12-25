import { STYLE_CHIPS } from "../components/panel/panelOptions.ts";
import type { HistoryItem } from "../types/domain";
import type { Turn } from "../platform/android/ui/contracts";

export const ratios = ["auto", "1:1", "2:3", "9:16", "3:2", "16:9"] as const;
export const resolutions = ["1K", "2K", "4K"] as const;
const qualities = ["auto", "low", "medium", "high"] as const;
const styles = STYLE_CHIPS.map((c) => c.id);
const string = { type: "string" };
const strings = { type: "array", items: string };
const nullable = (values: readonly string[]) => ({ type: ["string", "null"], enum: [...values, null] });
const record = (properties: object) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required: Object.keys(properties),
});
export const agentSchema = record({
  action: { type: "string", enum: ["generate", "edit", "ask"] },
  base: { type: ["string", "null"] },
  prompt: string,
  params: record({
    ratio: nullable(ratios),
    resolution: nullable(resolutions),
    quality: nullable(qualities),
    count: { type: ["integer", "null"], minimum: 1, maximum: 4 },
    style: nullable(styles),
  }),
  summary: string,
  question: string,
  choices: strings,
  suggestions: { ...strings, minItems: 3, maxItems: 3 },
});

export type Params = {
  ratio: (typeof ratios)[number] | null;
  resolution: (typeof resolutions)[number] | null;
  quality: (typeof qualities)[number] | null;
  count: number | null;
  style: string | null;
};
export type Manual = Partial<Record<keyof Params | "advanced", boolean>>;
// A concrete image number is more reliable than a model copying opaque history ids.
export function numberedImage(text: string, turns: Turn[]) {
  const match = /^\s*(?:把|将|用|选|基于)?第\s*([一二三四1-4])\s*张/.exec(text);
  if (!match) return;
  const number = Number(match[1]) || "一二三四".indexOf(match[1]) + 1;
  return turns.findLast((turn) => turn.results.length >= number)?.results[number - 1];
}

export function applyAgentRules(
  reply: Record<string, unknown>,
  turns: Turn[],
  manual: Manual = {},
  userText = "",
) {
  const { action, base, prompt, summary, choices, question, suggestions } = reply;
  const params = reply.params as Params;
  const invalid = new Error("助手返回的画图要求不完整");
  const list = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((x) => typeof x === "string" && x.trim());
  if (action === "ask") {
    if (typeof question !== "string" || !question.trim() || !list(choices) || !choices.length) throw invalid;
    return { action, question, choices } as const;
  }
  if (
    (action !== "generate" && action !== "edit") ||
    typeof prompt !== "string" ||
    !prompt.trim() ||
    typeof summary !== "string" ||
    !summary.trim() ||
    !list(suggestions) ||
    suggestions.length !== 3 ||
    !params ||
    (base !== null && typeof base !== "string") ||
    (params.count !== null && !Number.isInteger(params.count))
  )
    throw invalid;
  const result = { ...params };
  for (const [key, values] of Object.entries({
    ratio: ratios,
    resolution: resolutions,
    quality: qualities,
    style: styles,
  })) {
    const v = params[key as keyof Params];
    if (v !== null && !(values as readonly unknown[]).includes(v)) throw invalid;
  }
  for (const key of Object.keys(params) as (keyof Params)[]) if (manual[key]) result[key] = null;
  if (result.count !== null) result.count = Math.min(4, Math.max(1, result.count));
  let item: HistoryItem | undefined;
  if (action === "edit" && base) {
    turns.forEach((turn, i) =>
      turn.results.forEach((image, j) => {
        if (image.id === base || base.replace(/\s/g, "") === "第" + (i + 1) + "轮·图" + (j + 1)) item = image;
      }),
    );
  }
  if (item) item = numberedImage(userText, turns) ?? item;
  return { action: item ? "edit" : "generate", item, prompt, summary, suggestions, params: result } as const;
}
