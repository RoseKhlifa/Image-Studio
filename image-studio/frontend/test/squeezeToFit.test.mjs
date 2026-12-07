import assert from "node:assert/strict";
import test from "node:test";

const { fitSqueeze, squeezeAttributeValue, SQUEEZE_ATTR } = await import(
  "../src/platform/windows/workbench/useSqueezeToFit.ts"
);

// 只会读写属性的假元素，记下每一次写入。
function fakeRow(initial = null) {
  const attrs = new Map(initial === null ? [] : [[SQUEEZE_ATTR, initial]]);
  const writes = [];
  return {
    writes,
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => {
      attrs.set(name, value);
      writes.push(value);
    },
    removeAttribute: (name) => {
      if (attrs.delete(name)) writes.push(null);
    },
  };
}

function levelOf(row) {
  return (row.getAttribute(SQUEEZE_ATTR) ?? "").split(" ").filter(Boolean).length;
}

// 每一级收完后这一行要多宽；可用的是 514。
function overflowsWith(row, widths) {
  return () => widths[levelOf(row)] > 514;
}

test("级数是累加的：第 3 级写成 1 2 3，CSS 用 ~= 匹配", () => {
  assert.equal(squeezeAttributeValue(0), null);
  assert.equal(squeezeAttributeValue(1), "1");
  assert.equal(squeezeAttributeValue(3), "1 2 3");
});

test("从不收开始一级一级加，放得下就停", () => {
  const row = fakeRow();
  assert.equal(fitSqueeze(row, 4, overflowsWith(row, [700, 600, 500, 450, 400])), 2);
  assert.equal(row.getAttribute(SQUEEZE_ATTR), "1 2");
});

test("收到最后一级还放不下就停在最后一级", () => {
  const row = fakeRow();
  assert.equal(fitSqueeze(row, 4, () => true), 4);
  assert.equal(row.getAttribute(SQUEEZE_ATTR), "1 2 3 4");
});

test("地方变大了会退回去，放得下时属性去掉", () => {
  const row = fakeRow("1 2 3");
  assert.equal(fitSqueeze(row, 4, overflowsWith(row, [500, 480, 460, 440, 420])), 0);
  assert.equal(row.getAttribute(SQUEEZE_ATTR), null);
});

test("本来就放得下时不写属性，打字时不会来回改样式", () => {
  const row = fakeRow();
  assert.equal(fitSqueeze(row, 4, () => false), 0);
  assert.deepEqual(row.writes, []);
});
