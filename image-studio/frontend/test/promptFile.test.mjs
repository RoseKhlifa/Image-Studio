import assert from "node:assert/strict";
import test from "node:test";
import { parsePromptList, readPromptFile } from "../src/lib/promptFile.ts";

test("UTF-8、BOM、GB18030，按扩展名或 MIME 导入", async () => {
  assert.equal(await readPromptFile(new File(["\ufeff海边"], "a.TXT")), "海边");
  assert.equal(await readPromptFile(new File(["  海边\n"], "a", { type: "text/plain" })), "  海边\n");
  assert.equal(await readPromptFile(new File([Uint8Array.of(0xd6, 0xd0, 0xce, 0xc4)], "a.text")), "中文");
  await assert.rejects(readPromptFile(new File([Uint8Array.of(0xff)], "a.txt")), /编码/);
});

test("拒绝空文件、非文本和超过 200 KB 的文件", async () => {
  await assert.rejects(readPromptFile(new File([" \n"], "a.md")), /没有提示词/);
  await assert.rejects(readPromptFile(new File(["x"], "a.png")), /txt/);
  const limit = 200 * 1024;
  assert.equal((await readPromptFile(new File(["x".repeat(limit)], "a.md"))).length, limit);
  await assert.rejects(readPromptFile(new File(["x".repeat(limit + 1)], "a.md")), /超过 200 KB/);
});

test("Markdown 保留排版，只剥离开头元数据和注释", async () => {
  const source = "---\r\ntitle: hi\r\n---\r\n# 标题\n**猫**<!--hidden\nx-->  \n---";
  assert.equal(await readPromptFile(new File([source], "a.markdown")), "# 标题\n**猫**  \n---");
  assert.equal(await readPromptFile(new File([source], "a.txt")), source);
});

test("列表去除注释、标题、空行和列表符号，保留重复项并截取 500 条", () => {
  const source = "---\ntitle: hi\n---\n # 标题\n // 说明\n\n- 猫\r\n * 狗 \n12. 雀\n> 鱼\n> - 猫";
  assert.deepEqual(parsePromptList(source).lines, ["猫", "狗", "雀", "鱼", "猫"]);
  const list = parsePromptList("猫\n".repeat(500) + "狗");
  assert.equal(list.total, 501);
  assert.equal(list.lines.length, 500);
  assert.equal(list.lines.at(-1), "猫");
});
