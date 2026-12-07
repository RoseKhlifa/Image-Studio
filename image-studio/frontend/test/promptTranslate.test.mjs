import assert from "node:assert/strict";
import test from "node:test";

const lib = await import("../src/lib/promptTranslate.ts");
const kernel = await import("../../../shared/kernel/requestModel.js");

test("汉字占多数就译成英文，否则译成中文", () => {
  assert.equal(lib.detectTranslateTarget("一只戴墨镜的猫，赛博朋克风格"), "en");
  assert.equal(lib.detectTranslateTarget("a cat wearing sunglasses, cyberpunk"), "zh");
  // 中文里夹几个英文参数词还是中文为主（汉字 3 个 > 拉丁词 2 个）。
  assert.equal(lib.detectTranslateTarget("一只猫，8k, HDR"), "en");
  // 英文里夹一两个汉字还是英文为主。
  assert.equal(lib.detectTranslateTarget("a cat in a 和风 garden, soft light"), "zh");
});

test("标点、数字和空白不参与方向判断", () => {
  // 汉字 4 个 > 拉丁词 1 个（HDR）。
  assert.equal(lib.detectTranslateTarget("高清猫咪 1024x1024 2 HDR"), "en");
  // 一个汉字都没有时按「否则」走，译成中文。
  assert.equal(lib.detectTranslateTarget("1024x1024"), "zh");
  assert.equal(lib.detectTranslateTarget(""), "zh");
  assert.equal(lib.detectTranslateTarget("   \n  "), "zh");
});

test("{A|B} 变量里的字母不算进方向判断", () => {
  // 变量里塞满英文时不应该把中文提示词判成英文为主。
  assert.equal(lib.detectTranslateTarget("一只猫 {red|blue|green|yellow}"), "en");
  assert.equal(lib.detectTranslateTarget("{猫|狗|兔子} in a garden"), "zh");
});test("目标语言的中文标签", () => {
  assert.equal(lib.translateTargetLabel("en"), "英文");
  assert.equal(lib.translateTargetLabel("zh"), "中文");
});

test("输入框还是译文时才给切回原文", () => {
  const translation = { before: "一只猫", after: "a cat" };
  assert.equal(lib.promptTranslationRevertText("a cat", translation), "一只猫");
  // 用户改过提示词，入口就消失。
  assert.equal(lib.promptTranslationRevertText("a cat on a sofa", translation), null);
  assert.equal(lib.promptTranslationRevertText("", translation), null);
  // 没有译过，或者译文和原文一样，都没有可切的。
  assert.equal(lib.promptTranslationRevertText("a cat", null), null);
  assert.equal(lib.promptTranslationRevertText("a cat", { before: "a cat", after: "a cat" }), null);
});

test("远程内核的直译请求带上方向，并要求忠实不扩写", () => {
  const payload = kernel.buildPromptOptimizePayload(
    { prompt: "一只猫 {A|B}", mode: "generate", textModelID: "gpt-6-sol", task: "translate", targetLanguage: "en" },
    [],
  );
  assert.match(payload.instructions, /^Translate the user's text into English\./);
  assert.match(payload.instructions, /do not expand/);
  assert.match(payload.instructions, /\{A\|B\}/);
  assert.match(payload.instructions, /Preserve the original line breaks/);
  assert.equal(payload.input[0].content[0].text, "Text to translate:\n一只猫 {A|B}");

  const toChinese = kernel.buildPromptOptimizePayload(
    { prompt: "a cat", mode: "edit", task: "translate", targetLanguage: "zh" },
    [],
  );
  assert.match(toChinese.instructions, /^Translate the user's text into Simplified Chinese\./);
  // 直译不追加图生图那句。
  assert.doesNotMatch(toChinese.instructions, /preserve edit intent/);
});

test("认不出目标语言时让模型自己定方向", () => {
  for (const targetLanguage of ["", "fr", undefined]) {
    const payload = kernel.buildPromptOptimizePayload(
      { prompt: "a cat", mode: "generate", task: "translate", targetLanguage },
      [],
    );
    assert.match(payload.instructions, /into English if it is mostly Chinese, otherwise into Simplified Chinese/);
  }
});

test("默认的优化和反推请求一点没变", () => {
  const optimize = kernel.buildPromptOptimizePayload({ prompt: "一只猫", mode: "generate" }, []);
  assert.match(optimize.instructions, /^Rewrite the user's image prompt/);
  assert.equal(optimize.input[0].content[0].text, "Original prompt:\n一只猫");

  // 认不出来的 task 也按优化走。
  const unknownTask = kernel.buildPromptOptimizePayload({ prompt: "一只猫", mode: "generate", task: "nonsense" }, []);
  assert.deepEqual(unknownTask.instructions, optimize.instructions);

  const edit = kernel.buildPromptOptimizePayload({ prompt: "换个背景", mode: "edit", task: "optimize" }, []);
  assert.match(edit.instructions, /preserve edit intent/);

  const describe = kernel.buildPromptOptimizePayload({ prompt: "", mode: "describe" }, ["data:image/png;base64,AQID"]);
  assert.match(describe.instructions, /^Analyze the attached image/);
  assert.equal(describe.input[0].content[0].text, "为所附图片反推一段可用于重新生成相似画面的完整提示词。");
  assert.equal(describe.input[0].content[1].image_url, "data:image/png;base64,AQID");
});
