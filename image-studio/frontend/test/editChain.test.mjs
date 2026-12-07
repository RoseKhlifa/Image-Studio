import assert from "node:assert/strict";
import test from "node:test";

const chain = await import("../src/lib/editChain.ts");

function edit(id, savedPath, sourcePath, extra = {}) {
  return {
    id,
    createdAt: 1000,
    mode: "edit",
    prompt: `prompt ${id}`,
    size: "1024x1024",
    quality: "high",
    savedPath,
    sourcePaths: sourcePath ? [sourcePath] : undefined,
    ...extra,
  };
}

function generate(id, savedPath) {
  return { id, createdAt: 900, mode: "generate", prompt: `prompt ${id}`, size: "1024x1024", quality: "high", savedPath };
}

// lookup 用一张「出图文件 → 记录」的表模拟存储，顺带记下被查过几次。
function lookupFrom(records) {
  const byPath = new Map(records.filter((r) => r.savedPath).map((r) => [r.savedPath.toLowerCase(), r]));
  const asked = [];
  return {
    asked,
    lookup: async (savedPath) => {
      asked.push(savedPath);
      return byPath.get(savedPath.toLowerCase()) ?? null;
    },
  };
}

test("第一张源图：新记录用 sourcePaths，旧记录退回 parentId", () => {
  assert.equal(chain.firstSourcePath(edit("a", "/out/a.png", "/out/b.png")), "/out/b.png");
  // 多张参考图时只看第一张。
  assert.equal(
    chain.firstSourcePath({ ...edit("a", "/out/a.png"), sourcePaths: [" /out/first.png ", "/out/second.png"] }),
    "/out/first.png",
  );
  // 旧记录只记了 parentId。
  assert.equal(chain.firstSourcePath({ ...edit("a", "/out/a.png"), parentId: "/out/old.png" }), "/out/old.png");
  // parentId 是记录 id 而不是路径时不当文件。
  assert.equal(chain.firstSourcePath({ ...edit("a", "/out/a.png"), parentId: "9b1d3c" }), "");
  // 文生图和空值没有源图。
  assert.equal(chain.firstSourcePath(generate("g", "/out/g.png")), "");
  assert.equal(chain.firstSourcePath(null), "");
});

test("路径比较不分大小写，也不管斜杠方向", () => {
  assert.equal(chain.samePath("C:\\out\\A.png", "c:/out/a.png"), true);
  assert.equal(chain.samePath("/out/a.png", "/out/b.png"), false);
  assert.equal(chain.samePath("", "/out/a.png"), false);
  assert.equal(chain.samePath(undefined, undefined), false);
});

test("顺着源图一层层往上，从最早一轮排到当前这条", async () => {
  const root = generate("r", "/out/r.png");
  const middle = edit("m", "/out/m.png", "/out/r.png");
  const current = edit("c", "/out/c.png", "/out/m.png");
  const { lookup } = lookupFrom([root, middle, current]);

  const result = await chain.buildEditChain(current, lookup);
  assert.deepEqual(result.items.map((item) => item.id), ["r", "m", "c"]);
  // 走到文生图就是源头，没有断。
  assert.equal(result.truncated, false);
});

test("查不到上一轮时链断在那里", async () => {
  const current = edit("c", "/out/c.png", "/out/gone.png");
  const { lookup, asked } = lookupFrom([current]);

  const result = await chain.buildEditChain(current, lookup);
  assert.deepEqual(result.items.map((item) => item.id), ["c"]);
  assert.equal(result.truncated, true);
  assert.deepEqual(asked, ["/out/gone.png"]);
});

test("最多 10 层，再长也停下来并标记断开", async () => {
  // 一条 15 轮的链，每轮都改上一轮的图。
  const records = [];
  for (let i = 0; i < 15; i += 1) {
    records.push(edit(`step-${i}`, `/out/${i}.png`, i === 0 ? "" : `/out/${i - 1}.png`));
  }
  const current = records[14];
  const { lookup } = lookupFrom(records);

  const result = await chain.buildEditChain(current, lookup);
  assert.equal(result.items.length, chain.MAX_EDIT_CHAIN_DEPTH);
  // 当前这条在最后。
  assert.equal(result.items.at(-1).id, "step-14");
  // 还没到源头就用完了层数。
  assert.equal(result.truncated, true);
});

test("数据成环时不会无限找下去", async () => {
  // 两条记录互相指着对方的图。
  const a = edit("a", "/out/a.png", "/out/b.png");
  const b = edit("b", "/out/b.png", "/out/a.png");
  const { lookup } = lookupFrom([a, b]);

  const result = await chain.buildEditChain(a, lookup);
  // a ← b 之后又指回 a，到此为止。
  assert.deepEqual(result.items.map((item) => item.id), ["b", "a"]);
  assert.equal(result.truncated, false);
});

test("记录指向自己的出图文件也不会卡住", async () => {
  const self = edit("s", "/out/s.png", "/out/s.png");
  const { lookup } = lookupFrom([self]);
  const result = await chain.buildEditChain(self, lookup);
  assert.deepEqual(result.items.map((item) => item.id), ["s"]);
});

test("不是图生图的记录没有修改链", async () => {
  const { lookup, asked } = lookupFrom([]);
  const result = await chain.buildEditChain(generate("g", "/out/g.png"), lookup);
  assert.deepEqual(result.items, []);
  assert.equal(result.truncated, false);
  // 连查都不用查。
  assert.deepEqual(asked, []);
});

test("图生图但没记源图时也没有链", async () => {
  const { lookup } = lookupFrom([]);
  const result = await chain.buildEditChain(edit("c", "/out/c.png"), lookup);
  assert.deepEqual(result.items.map((item) => item.id), ["c"]);
  assert.equal(result.truncated, false);
});

test("在已加载的历史里按出图文件找记录", () => {
  const history = [generate("a", "C:\\out\\a.png"), generate("b", "C:\\out\\b.png")];
  assert.equal(chain.findLoadedBySavedPath(history, "c:/out/b.png").id, "b");
  assert.equal(chain.findLoadedBySavedPath(history, "C:\\out\\zzz.png"), null);
  assert.equal(chain.findLoadedBySavedPath([], "/out/a.png"), null);
});
