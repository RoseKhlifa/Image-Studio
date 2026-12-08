import assert from "node:assert/strict";
import test from "node:test";

const { clearedPromptRestoreText, promptToKeepOnClear, shouldForgetClearedPrompt } = await import(
  "../src/lib/promptClear.ts"
);

test("清空时记下原文，原样保留换行和首尾空格", () => {
  assert.equal(promptToKeepOnClear("一只猫"), "一只猫");
  assert.equal(promptToKeepOnClear("  第一行\n第二行  "), "  第一行\n第二行  ");
});

test("只有空白的提示词清空后不给撤销", () => {
  assert.equal(promptToKeepOnClear(""), null);
  assert.equal(promptToKeepOnClear(" \n\t "), null);
});

test("输入框还空着时才能撤销", () => {
  assert.equal(clearedPromptRestoreText("", "一只猫"), "一只猫");
  assert.equal(clearedPromptRestoreText("a", "一只猫"), null);
  assert.equal(clearedPromptRestoreText(" ", "一只猫"), null);
  assert.equal(clearedPromptRestoreText("", null), null);
});

test("输入框写进新内容后原文作废", () => {
  // 手输第一个字、套模板、换历史提示词都是从空变成有字。
  assert.equal(shouldForgetClearedPrompt("a", "", "一只猫"), true);
  assert.equal(shouldForgetClearedPrompt("新的提示词", "", "一只猫"), true);
});

test("清空本身和别的字段变化都不会让原文作废", () => {
  // 清空那一下是从有字变成空。
  assert.equal(shouldForgetClearedPrompt("", "一只猫", "一只猫"), false);
  // 提示词没变（别的字段在变）。
  assert.equal(shouldForgetClearedPrompt("", "", "一只猫"), false);
  // 本来就没有记下原文。
  assert.equal(shouldForgetClearedPrompt("a", "", null), false);
});
