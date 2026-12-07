import assert from "node:assert/strict";
import test from "node:test";

const roles = await import("../src/lib/sourceRoles.ts");

test("unknown roles are treated as unset", () => {
  assert.equal(roles.normalizeSourceRole("style"), "style");
  assert.equal(roles.normalizeSourceRole("nonsense"), undefined);
  assert.equal(roles.normalizeSourceRole(null), undefined);
  assert.equal(roles.normalizeSourceRole(7), undefined);
});

test("every role has a short tag for the thumbnail", () => {
  for (const option of roles.SOURCE_ROLE_OPTIONS) {
    assert.ok(option.tag.length > 0 && option.tag.length <= 3, `${option.id}: ${option.tag}`);
    assert.ok(option.label.length > 0);
    assert.ok(option.clause.length > 0);
  }
  assert.equal(roles.sourceRoleTag("composition"), "构图");
  assert.equal(roles.sourceRoleTag(undefined), "");
});

test("the clause numbers references by their place in the request", () => {
  const sources = [
    // 第 1 张是要改的原图，设了也不算。
    { path: "a", role: "subject" },
    { path: "b" },
    { path: "c", role: "style" },
    { path: "d", role: "composition" },
  ];
  const clause = roles.sourceRoleClause(sources);
  assert.match(clause, /^参考图分工：/);
  // 编号是第 3 张、第 4 张，没设的第 2 张跳过。
  assert.match(clause, /第 3 张只学画风/);
  assert.match(clause, /第 4 张只学构图/);
  assert.ok(!clause.includes("第 1 张"));
  assert.ok(!clause.includes("第 2 张"));
  // 画风那条要说明别照搬人物物体。
  assert.match(clause, /不要照搬它的人物、物体和构图/);
  assert.ok(clause.endsWith("。"));

  // 一张都没设就没有这句。
  assert.equal(roles.sourceRoleClause([{ path: "a" }, { path: "b" }]), "");
  assert.equal(roles.sourceRoleClause([]), "");
});

test("the clause rides on edit prompts only, with punctuation tidied", () => {
  const sources = [{ path: "a" }, { path: "b", role: "lighting" }];
  // 文生图没有参考图，不拼。
  assert.equal(roles.applySourceRoles("画只猫", sources, "generate"), "画只猫");

  const edited = roles.applySourceRoles("换个背景", sources, "edit");
  assert.equal(edited, "换个背景。参考图分工：第 2 张只学光影方向、明暗和配色，不要照搬它的人物、物体和构图。");

  // 本来就有句号就不再补一个。
  assert.match(roles.applySourceRoles("换个背景。", sources, "edit"), /^换个背景。参考图分工/);
  // 提示词是空的时候只留约束句。
  assert.match(roles.applySourceRoles("", sources, "edit"), /^参考图分工/);
  // 没设分工时原样返回。
  assert.equal(roles.applySourceRoles("换个背景", [{ path: "a" }], "edit"), "换个背景");
});
