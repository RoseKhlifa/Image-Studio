import assert from "node:assert/strict";
import test from "node:test";

const { replaceFieldText } = await import("../src/lib/textFieldEdit.ts");

// 假输入框：execCommand 照浏览器的样子改 value（插入时 \r\n 存成 \n），记下调用顺序。
function fakeField(value, { execCommand } = {}) {
  const calls = [];
  const field = {
    value,
    focus: () => calls.push("focus"),
    select: () => calls.push("select"),
    ownerDocument: {
      execCommand: execCommand ?? ((command, _ui, text) => {
        calls.push(command);
        field.value = command === "delete" ? "" : String(text).replace(/\r\n?/g, "\n");
        return true;
      }),
    },
  };
  return { field, calls };
}

test("清空用 delete，先聚焦再全选", () => {
  const { field, calls } = fakeField("一只猫");
  assert.equal(replaceFieldText(field, ""), true);
  assert.equal(field.value, "");
  assert.deepEqual(calls, ["focus", "select", "delete"]);
});

test("放回原文用 insertText，换行照样放回去", () => {
  const { field, calls } = fakeField("");
  assert.equal(replaceFieldText(field, "第一行\r\n第二行"), true);
  assert.equal(field.value, "第一行\n第二行");
  assert.deepEqual(calls, ["focus", "select", "insertText"]);
});

test("没有 execCommand 时不动输入框，交给 store", () => {
  const field = { value: "一只猫", focus() {}, select() {}, ownerDocument: {} };
  assert.equal(replaceFieldText(field, ""), false);
  assert.equal(field.value, "一只猫");
  assert.equal(replaceFieldText({ ...field, ownerDocument: null }, ""), false);
});

test("命令失败、抛错或者没改成都算没改成", () => {
  assert.equal(replaceFieldText(fakeField("a", { execCommand: () => false }).field, ""), false);
  assert.equal(replaceFieldText(fakeField("a", { execCommand: () => { throw new Error("x"); } }).field, ""), false);
  // 输入框被禁用时命令会落到别处：返回了 true，但输入框里还是原样。
  assert.equal(replaceFieldText(fakeField("a", { execCommand: () => true }).field, ""), false);
});
