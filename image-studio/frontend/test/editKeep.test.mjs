import assert from "node:assert/strict";
import test from "node:test";

const editKeep = await import("../src/lib/editKeep.ts");

const ALL_IDS = editKeep.EDIT_KEEP_OPTIONS.map((option) => option.id);

test("每个选项都有中英两套措辞", () => {
  assert.deepEqual(ALL_IDS, ["person", "product", "background", "composition", "style"]);
  for (const option of editKeep.EDIT_KEEP_OPTIONS) {
    assert.ok(option.label.length > 0, `${option.id} 缺少名字`);
    assert.ok(option.hint.length > 0 && option.hint.length <= 14, `${option.id} 的小字要有、且一行放得下`);
    assert.ok(option.zh.endsWith("。"), `${option.id} 中文句子要以句号结束`);
    assert.ok(/[.]$/.test(option.en), `${option.id} 英文句子要以句点结束`);
  }
});

test("商品和人物的约束句点明具体特征", () => {
  const product = editKeep.editKeepOption("product");
  for (const word of ["外形", "颜色", "材质", "Logo"]) {
    assert.ok(product.zh.includes(word), `商品约束少了「${word}」`);
  }
  const person = editKeep.editKeepOption("person");
  for (const word of ["脸", "发型", "服装", "体型"]) {
    assert.ok(person.zh.includes(word), `人物约束少了「${word}」`);
  }
});

test("normalizeEditKeep 丢掉无效 id、去重并排好顺序", () => {
  assert.deepEqual(editKeep.normalizeEditKeep(["style", "person", "person", "nope", 7, null]), ["person", "style"]);
  assert.deepEqual(editKeep.normalizeEditKeep("person"), []);
  assert.deepEqual(editKeep.normalizeEditKeep(undefined), []);
});

test("toggleEditKeep 加和减都保持固定顺序", () => {
  assert.deepEqual(editKeep.toggleEditKeep(["style"], "person"), ["person", "style"]);
  assert.deepEqual(editKeep.toggleEditKeep(["person", "style"], "person"), ["style"]);
});

test("文生图不拼约束", () => {
  assert.equal(editKeep.applyEditKeep("一只猫", ALL_IDS, "generate"), "一只猫");
});

test("没勾选时提示词原样返回", () => {
  assert.equal(editKeep.applyEditKeep("把背景换成海边", [], "edit"), "把背景换成海边");
  assert.equal(editKeep.applyEditKeep("把背景换成海边", ["nope"], "edit"), "把背景换成海边");
});

test("提示词有汉字就拼中文约束，并补上句号", () => {
  const out = editKeep.applyEditKeep("把背景换成黄昏的海边", ["product"], "edit");
  assert.equal(out, "把背景换成黄昏的海边。" + editKeep.editKeepOption("product").zh);
});

test("提示词自带标点时不重复补标点", () => {
  const out = editKeep.applyEditKeep("把背景换成海边。", ["person"], "edit");
  assert.equal(out, "把背景换成海边。" + editKeep.editKeepOption("person").zh);
});

test("纯英文提示词拼英文约束", () => {
  const out = editKeep.applyEditKeep("replace the background", ["product"], "edit");
  assert.equal(out, "replace the background. " + editKeep.editKeepOption("product").en);
  assert.ok(!/[一-鿿]/.test(out), "英文提示词里不应出现汉字");
});

test("多项按固定顺序拼在提示词末尾", () => {
  const out = editKeep.applyEditKeep("换个背景", ["style", "person"], "edit");
  const expected = "换个背景。" + editKeep.editKeepOption("person").zh + editKeep.editKeepOption("style").zh;
  assert.equal(out, expected);
  assert.ok(out.startsWith("换个背景"), "原提示词要留在最前面");
});

test("空提示词只留约束句", () => {
  assert.equal(editKeep.applyEditKeep("", ["person"], "edit"), editKeep.editKeepOption("person").en);
  assert.equal(editKeep.applyEditKeep("   ", ["person"], "edit"), editKeep.editKeepOption("person").en);
});

test("editKeepClause 和 applyEditKeep 拼的内容一致", () => {
  const clause = editKeep.editKeepClause(["person", "product"], true);
  assert.ok(editKeep.applyEditKeep("改图", ["person", "product"], "edit").endsWith(clause));
  assert.equal(editKeep.editKeepClause([], true), "");
});

test("editKeepSummary 超过两项时折叠成 +N", () => {
  assert.equal(editKeep.editKeepSummary([]), "");
  assert.equal(editKeep.editKeepSummary(["person"]), "人物");
  assert.equal(editKeep.editKeepSummary(["person", "product"]), "人物·商品");
  assert.equal(editKeep.editKeepSummary(["person", "product", "style"]), "人物·商品 +1");
  assert.equal(editKeep.editKeepSummary(ALL_IDS), "人物·商品 +3");
});

test("promptLooksChinese 只看有没有汉字", () => {
  assert.equal(editKeep.promptLooksChinese("a cat 猫"), true);
  assert.equal(editKeep.promptLooksChinese("a cat"), false);
  assert.equal(editKeep.promptLooksChinese(""), false);
});
