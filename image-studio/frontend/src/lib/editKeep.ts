// 图生图时要求保持不变的部分（人物、商品、背景……），提交时拼进提示词。
// 只是提示词约束，模型不一定完全照做；要严格不动的区域用蒙版。

export type EditKeepId = string;

export function applyEditKeep(prompt: string, _ids: readonly EditKeepId[], _mode: "generate" | "edit"): string {
  return prompt;
}
