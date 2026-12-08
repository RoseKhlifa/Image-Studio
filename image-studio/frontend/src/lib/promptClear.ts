// 一键清空提示词：清掉前的原文先记着，输入框还空着时可以「撤销」放回去。
// 输入框里一有新内容（手输、套模板、换历史提示词、反推……都算）原文就作废，
// 免得很久以后输入框又空了，还冒出一个早就不相干的「撤销」。

// 清空时要记下的原文。只有空白的不值得放回去，记成 null。
export function promptToKeepOnClear(prompt: string): string | null {
  return prompt.trim() ? prompt : null;
}

// 「撤销」要放回的原文；输入框不是空的，或者没有记下原文，就是 null。
export function clearedPromptRestoreText(prompt: string, cleared: string | null): string | null {
  if (cleared === null || prompt !== "") return null;
  return cleared;
}

// 输入框写进了新内容：清空前记下的原文不用再留。
export function shouldForgetClearedPrompt(
  prompt: string,
  previousPrompt: string,
  cleared: string | null,
): boolean {
  return cleared !== null && prompt !== previousPrompt && prompt !== "";
}
