import assert from "node:assert/strict";
import test from "node:test";

const pv = await import("../src/lib/promptVariants.ts");

test("a group needs at least two non-empty options", () => {
  assert.equal(pv.parsePromptVariants("一只猫，{红色|蓝色}的毛").groups.length, 1);
  assert.deepEqual(pv.parsePromptVariants("一只猫，{红色|蓝色}的毛").groups[0].options, ["红色", "蓝色"]);
  // 只有一个选项、空选项、什么都没有：都是普通花括号。
  for (const text of ["{红色}", "{红色|}", "{|蓝色}", "{|}", "{}", "{ | }"]) {
    assert.deepEqual(pv.parsePromptVariants(text).groups, [], text);
    assert.equal(pv.parsePromptVariants(text).hasVariants, false, text);
  }
});

test("options keep their inner text but lose the padding around them", () => {
  const plan = pv.parsePromptVariants("{ 红色 | 蓝色 | 深海 蓝 }");
  assert.deepEqual(plan.groups[0].options, ["红色", "蓝色", "深海 蓝"]);
});

test("a pasted JSON prompt is left completely alone", () => {
  const json = '{"prompt": "a cat", "style": "anime", "size": "1024x1024"}';
  assert.deepEqual(pv.parsePromptVariants(json).groups, []);
  assert.deepEqual(pv.expandPromptVariants(json), [{ prompt: json, label: "" }]);

  // 嵌套的 JSON：内层有引号，不算变量；外层跨行，也不算。
  const nested = '{\n  "a": {"b": 1},\n  "c": "x|y"\n}';
  assert.deepEqual(pv.parsePromptVariants(nested).groups, []);
  assert.deepEqual(pv.expandPromptVariants(nested), [{ prompt: nested, label: "" }]);
});

test("braces that cannot form a group stay verbatim", () => {
  // 组内不能有引号、换行、花括号。
  for (const text of ['{"红"|"蓝"}', "{红\n|蓝}", "{红|{蓝}}"]) {
    const plan = pv.parsePromptVariants(text);
    assert.deepEqual(plan.groups.map((group) => group.options), [], text);
  }
  // 单边花括号、没配对的：原样。
  assert.deepEqual(pv.parsePromptVariants("a|b 没有花括号").groups, []);
  assert.deepEqual(pv.parsePromptVariants("{红色|蓝色 少了右括号").groups, []);
});

test("full-width punctuation is ordinary text, not syntax", () => {
  // 全角竖线不是分隔符：这一组只有一个选项，所以整段原样保留。
  assert.deepEqual(pv.parsePromptVariants("{红色｜蓝色}").groups, []);
  assert.deepEqual(pv.expandPromptVariants("{红色｜蓝色}"), [{ prompt: "{红色｜蓝色}", label: "" }]);
  // 全角花括号也不是组。
  assert.deepEqual(pv.parsePromptVariants("｛红色|蓝色｝").groups, []);
});

test("the cartesian product keeps a stable order, last group changing fastest", () => {
  const variants = pv.expandPromptVariants("{红|蓝}的{猫|狗}");
  assert.deepEqual(variants.map((variant) => variant.prompt), ["红的猫", "红的狗", "蓝的猫", "蓝的狗"]);
  assert.deepEqual(variants.map((variant) => variant.label), ["红 · 猫", "红 · 狗", "蓝 · 猫", "蓝 · 狗"]);
});

test("three groups expand to every combination exactly once", () => {
  const variants = pv.expandPromptVariants("{a|b}{1|2}{x|y|z}");
  assert.equal(variants.length, 12);
  assert.equal(new Set(variants.map((variant) => variant.prompt)).size, 12);
  assert.equal(variants[0].prompt, "a1x");
  assert.equal(variants.at(-1).prompt, "b2z");
});

test("text around and between the groups is preserved", () => {
  const [first] = pv.expandPromptVariants("画一只{橘|黑}猫，坐在{窗台|沙发}上，JSON: {\"k\": 1}");
  assert.equal(first.prompt, '画一只橘猫，坐在窗台上，JSON: {"k": 1}');
});

test("no variables means one prompt and no label", () => {
  assert.deepEqual(pv.expandPromptVariants("普通提示词"), [{ prompt: "普通提示词", label: "" }]);
  assert.equal(pv.parsePromptVariants("普通提示词").comboCount, 1);
});

test("the image count multiplies the combinations by the batch size", () => {
  const plan = pv.parsePromptVariants("{a|b|c}");
  assert.equal(plan.comboCount, 3);
  assert.equal(pv.promptVariantImageCount(plan, 1), 3);
  assert.equal(pv.promptVariantImageCount(plan, 2), 6);
  // 乱七八糟的张数按 1 算。
  assert.equal(pv.promptVariantImageCount(plan, 0), 3);
  assert.equal(pv.promptVariantImageCount(plan, NaN), 3);
});

test("too many groups, combinations or images are refused with a reason", () => {
  assert.equal(pv.promptVariantLimitReason(pv.parsePromptVariants("{a|b}"), 1), null);
  // 7 组 > 6 组。
  const sevenGroups = pv.parsePromptVariants("{a|b}".repeat(7));
  assert.match(pv.promptVariantLimitReason(sevenGroups, 1), /最多 6 组/);
  // 3^4 = 81 种组合 > 32 种（只有 4 组，所以不是组数的错）。
  const fourGroups = pv.parsePromptVariants("{a|b|c}".repeat(4));
  assert.equal(fourGroups.comboCount, 81);
  assert.match(pv.promptVariantLimitReason(fourGroups, 1), /最多 32 种/);
  // 组合数不超，但乘上张数超了。
  const eight = pv.parsePromptVariants("{a|b}{c|d}{e|f}");
  assert.equal(eight.comboCount, 8);
  assert.equal(pv.promptVariantLimitReason(eight, 4), null);
  assert.match(pv.promptVariantLimitReason(eight, 5), /一共 40 张/);
  // 没有变量时不限制。
  assert.equal(pv.promptVariantLimitReason(pv.parsePromptVariants("普通"), 9), null);
});

test("variables refuse to run together with the other multiplying features", () => {
  assert.equal(pv.promptVariantConflictReason({ compare: false, loop: false, batchProcess: false }), null);
  assert.match(pv.promptVariantConflictReason({ compare: true, loop: false, batchProcess: false }), /多渠道对比/);
  assert.match(pv.promptVariantConflictReason({ compare: false, loop: true, batchProcess: false }), /循环出图/);
  assert.match(pv.promptVariantConflictReason({ compare: false, loop: false, batchProcess: true }), /批量目录处理/);
});

test("the composer hint and the confirm line say the combinations and the total", () => {
  const plan = pv.parsePromptVariants("{a|b|c}{x|y}");
  assert.equal(pv.promptVariantHint(plan, 1), "变量：6 种组合 · 共 6 张");
  assert.equal(pv.promptVariantHint(plan, 2), "变量：6 种组合 · 共 12 张");
  assert.equal(pv.promptVariantHint(pv.parsePromptVariants("普通"), 3), null);
  assert.equal(pv.promptVariantConfirmTitle(plan, 1), "这次会按 6 种组合各出 1 张，共 6 张。继续？");
});

test("every grid slot knows which combination it belongs to", () => {
  const variants = pv.expandPromptVariants("{红|蓝}");
  // 一种组合一张：格子 0、1。
  assert.deepEqual(pv.buildRunSlotVariants(variants, 1).labels, { 0: "红", 1: "蓝" });
  // 一种组合两张：同一种组合占相邻两格。
  assert.deepEqual(pv.buildRunSlotVariants(variants, 2).labels, { 0: "红", 1: "红", 2: "蓝", 3: "蓝" });
  assert.equal(pv.variantSlotIndex(0, 0, 2), 0);
  assert.equal(pv.variantSlotIndex(1, 0, 2), 2);
  assert.equal(pv.variantSlotIndex(1, 1, 2), 3);
});

test("inserting the template puts the cursor between the bars", () => {
  const empty = pv.insertPromptVariantTemplate("", 0, 0);
  assert.equal(empty.prompt, "{|}");
  assert.equal(empty.cursor, 2);

  const middle = pv.insertPromptVariantTemplate("一只猫", 2, 2);
  assert.equal(middle.prompt, "一只{|}猫");
  assert.equal(middle.prompt.slice(0, middle.cursor), "一只{|");

  // 选中一段：当第一个选项。
  const wrapped = pv.insertPromptVariantTemplate("红色的猫", 0, 2);
  assert.equal(wrapped.prompt, "{红色|}的猫");
  assert.equal(wrapped.prompt.slice(0, wrapped.cursor), "{红色|");
  // 插进去的就是一组合法变量（再补一个选项就能用）。
  assert.deepEqual(pv.parsePromptVariants("{红色|蓝色}的猫").groups[0].options, ["红色", "蓝色"]);

  // 越界的光标夹回范围内。
  assert.equal(pv.insertPromptVariantTemplate("abc", 99, 99).prompt, "abc{|}");
  assert.equal(pv.insertPromptVariantTemplate("abc", -5, -5).prompt, "{|}abc");
});
