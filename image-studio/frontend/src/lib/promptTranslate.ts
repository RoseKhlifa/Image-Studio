// 一键直译：判断译的方向，以及「切回原文」这个入口什么时候还在。
// 给上游的指令本身不在这里，桌面在 backend/prompt_optimize.go，
// 远程内核在 shared/kernel/requestModel.js，两边用同一套措辞。

export type TranslateTargetLanguage = "en" | "zh";

export type PromptTranslation = {
  // 直译前输入框里的原文。
  before: string;
  // 直译后放回输入框的译文。
  after: string;
};

const HAN = /\p{Script=Han}/u;
const LATIN = /\p{Script=Latin}/u;
// {A|B} 这类变量写法里的字母是占位符不是正文，不参与方向判断。
const VARIABLE_GROUP = /\{[^{}]*\}/gu;

// 汉字比拉丁词多就译成英文，否则译成中文。标点、数字和空白都不算。
// 比的是「汉字个数」对「拉丁单词个数」而不是对字母个数：一个汉字差不多
// 顶一个词，按字母算的话「一只猫，8k, HDR」这种中文提示词会被判成英文为主。
export function detectTranslateTarget(text: string): TranslateTargetLanguage {
  let han = 0;
  let latinWords = 0;
  let inLatinWord = false;
  for (const ch of String(text ?? "").replace(VARIABLE_GROUP, " ")) {
    if (HAN.test(ch)) {
      han += 1;
      inLatinWord = false;
    } else if (LATIN.test(ch)) {
      if (!inLatinWord) latinWords += 1;
      inLatinWord = true;
    } else {
      inLatinWord = false;
    }
  }
  return han > latinWords ? "en" : "zh";
}

export function translateTargetLabel(target: TranslateTargetLanguage): string {
  return target === "en" ? "英文" : "中文";
}

// 「切回原文」要恢复成的文字，没有可切的就是 null。输入框一旦被改过
// （手输、又优化了一次、换了条历史提示词都算），译文就不在了，入口消失。
export function promptTranslationRevertText(
  prompt: string,
  translation: PromptTranslation | null,
): string | null {
  if (!translation) return null;
  if (prompt !== translation.after) return null;
  if (translation.before === translation.after) return null;
  return translation.before;
}
