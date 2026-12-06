import assert from "node:assert/strict";
import test from "node:test";

const scenarios = await import("../src/lib/scenarios.ts");
const editKeep = await import("../src/lib/editKeep.ts");

const KEEP_IDS = new Set(editKeep.EDIT_KEEP_OPTIONS.map((option) => option.id));

test("分组是电商、漫剧、通用，每组都有场景", () => {
  assert.deepEqual(scenarios.SCENARIO_GROUPS.map((group) => group.id), ["ecommerce", "comic", "general"]);
  assert.deepEqual(scenarios.SCENARIO_GROUPS.map((group) => group.label), ["电商", "漫剧", "通用"]);
  for (const group of scenarios.SCENARIO_GROUPS) {
    assert.ok(scenarios.scenariosInGroup(group.id).length >= 3, `${group.label} 场景太少`);
  }
});

test("每个场景的字段都成立", () => {
  const ids = new Set();
  for (const scenario of scenarios.SCENARIOS) {
    assert.ok(!ids.has(scenario.id), `场景 id 重复：${scenario.id}`);
    ids.add(scenario.id);
    assert.ok(scenario.name.length > 0 && scenario.summary.length > 0, `${scenario.id} 缺名字或说明`);
    assert.ok(scenario.summary.length <= 20, `${scenario.id} 的说明太长，列表里一行放不下`);
    assert.ok(scenario.mode === "generate" || scenario.mode === "edit", `${scenario.id} 模式不对`);
    assert.ok(["fixed", "followSource"].includes(scenario.sizeMode), `${scenario.id} 尺寸模式不对`);
    assert.ok(["auto", "1:1", "3:2", "2:3", "16:9", "9:16", "7:4", "4:7"].includes(scenario.aspect), `${scenario.id} 比例不是内置比例`);
    assert.ok(["256", "512", "1k", "2k", "4k"].includes(scenario.resolution), `${scenario.id} 分辨率档位不对`);
    assert.ok(["auto", "opaque", "transparent"].includes(scenario.background), `${scenario.id} 背景取值不对`);
    for (const id of scenario.keep) {
      assert.ok(KEEP_IDS.has(id), `${scenario.id} 勾了不存在的保持项 ${id}`);
    }
  }
});

test("需要图的场景都是图生图，文生图的场景不需要图", () => {
  for (const scenario of scenarios.SCENARIOS) {
    if (scenario.needsImage) assert.equal(scenario.mode, "edit", `${scenario.id} 需要图却不是图生图`);
    if (scenario.mode === "generate") {
      assert.equal(scenario.needsImage, false, `${scenario.id} 是文生图却要求有图`);
      assert.deepEqual([...scenario.keep], [], `${scenario.id} 是文生图，不该勾保持项`);
    }
  }
});

test("透明底场景用 transparent 并输出 PNG", () => {
  const cutout = scenarios.findScenario("product-cutout");
  assert.equal(cutout.background, "transparent");
  assert.equal(cutout.outputFormat, "png");
  // 只有抠图这类场景要透明底，别的场景别乱设。
  for (const scenario of scenarios.SCENARIOS) {
    if (scenario.background !== "transparent") continue;
    assert.ok(["png", "webp"].includes(scenario.outputFormat), `${scenario.id} 透明底需要 PNG 或 WebP`);
  }
});

test("每个场景的提示词都有要填的【】", () => {
  for (const scenario of scenarios.SCENARIOS) {
    assert.ok(scenarios.countPlaceholders(scenario.prompt) >= 1, `${scenario.id} 没有要填的地方`);
    assert.ok(scenarios.firstPlaceholderRange(scenario.prompt) !== null, `${scenario.id} 找不到第一个占位`);
    assert.ok(scenario.prompt.length >= 60, `${scenario.id} 的提示词骨架太单薄`);
    assert.ok(!/【[^【】]*【/.test(scenario.prompt), `${scenario.id} 的【】嵌套了`);
    const open = (scenario.prompt.match(/【/g) ?? []).length;
    const close = (scenario.prompt.match(/】/g) ?? []).length;
    assert.equal(open, close, `${scenario.id} 的【】没有配对`);
  }
});

test("商品类场景勾上保持商品，角色类场景勾上保持人物和画风", () => {
  for (const id of ["product-white", "product-scene", "product-cutout", "product-model", "product-poster"]) {
    assert.ok(scenarios.findScenario(id).keep.includes("product"), `${id} 应该保持商品`);
  }
  for (const id of ["character-sheet", "expression-sheet", "storyboard", "four-panel"]) {
    const keep = scenarios.findScenario(id).keep;
    assert.ok(keep.includes("person"), `${id} 应该保持人物`);
    assert.ok(keep.includes("style"), `${id} 应该保持画风`);
  }
});

test("提示词里写清了行内的要求", () => {
  const main = scenarios.findScenario("product-white").prompt;
  for (const word of ["白", "光", "阴影"]) {
    assert.ok(main.includes(word), `主图提示词少了「${word}」`);
  }
  const sheet = scenarios.findScenario("character-sheet").prompt;
  for (const word of ["正面", "侧面", "背面", "画风"]) {
    assert.ok(sheet.includes(word), `三视图提示词少了「${word}」`);
  }
  const shot = scenarios.findScenario("storyboard").prompt;
  for (const word of ["景别", "机位"]) {
    assert.ok(shot.includes(word), `分镜提示词少了「${word}」`);
  }
});

test("findScenario 找不到返回 null", () => {
  assert.equal(scenarios.findScenario("nope"), null);
  assert.equal(scenarios.findScenario(""), null);
});

test("groupedScenarios 覆盖全部场景且保持分组顺序", () => {
  const grouped = scenarios.groupedScenarios();
  assert.deepEqual(grouped.map((group) => group.id), ["ecommerce", "comic", "general"]);
  assert.equal(grouped.reduce((total, group) => total + group.items.length, 0), scenarios.SCENARIOS.length);
});

test("空白画布上的推荐场景存在且不重复", () => {
  const featured = scenarios.featuredScenarios();
  assert.equal(featured.length, scenarios.FEATURED_SCENARIO_IDS.length);
  assert.ok(featured.length >= 3 && featured.length <= 4, "空状态上别堆太多卡片");
  assert.equal(new Set(featured.map((scenario) => scenario.id)).size, featured.length);
});

test("firstPlaceholderRange 给出可以直接选中的下标", () => {
  const text = "把【商品名称】放进【场景】里";
  const range = scenarios.firstPlaceholderRange(text);
  assert.deepEqual(range, { start: 1, end: 7 });
  assert.equal(text.slice(range.start, range.end), "【商品名称】");
  assert.equal(scenarios.firstPlaceholderRange("没有占位"), null);
  assert.deepEqual(scenarios.firstPlaceholderRange("【】"), { start: 0, end: 2 });
});

test("countPlaceholders 数出所有要填的地方", () => {
  assert.equal(scenarios.countPlaceholders("【a】和【b】"), 2);
  assert.equal(scenarios.countPlaceholders("没有"), 0);
});
