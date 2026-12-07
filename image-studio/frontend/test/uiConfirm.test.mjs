import assert from "node:assert/strict";
import test from "node:test";

const { registerUIConfirm, requestUIConfirm } = await import("../src/state/uiConfirm.ts");

test("a registered confirm box answers, and unregistering falls back", async () => {
  const asked = [];
  const unregister = registerUIConfirm(async (request) => {
    asked.push(request.title);
    return false;
  });
  assert.equal(await requestUIConfirm({ title: "超出每天的上限" }), false);
  assert.deepEqual(asked, ["超出每天的上限"]);

  unregister();
  // 测试环境没有 confirm：直接放行。
  assert.equal(await requestUIConfirm({ title: "再问一次" }), true);
  assert.deepEqual(asked, ["超出每天的上限"]);
});

test("without a registered box the system confirm is used", async () => {
  const seen = [];
  globalThis.confirm = (text) => {
    seen.push(text);
    return false;
  };
  try {
    assert.equal(await requestUIConfirm({ title: "标题", message: "说明" }), false);
    assert.deepEqual(seen, ["标题\n\n说明"]);
  } finally {
    delete globalThis.confirm;
  }
});

test("an old registration cannot remove a newer one", async () => {
  const first = registerUIConfirm(async () => false);
  const second = registerUIConfirm(async () => true);
  first();
  assert.equal(await requestUIConfirm({ title: "x" }), true);
  second();
});
