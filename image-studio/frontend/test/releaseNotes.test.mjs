import assert from "node:assert/strict";
import test from "node:test";

const { parseReleaseNotes, parseReleaseNoteInlines } = await import("../src/lib/releaseNotes.ts");

const text = (value) => ({ kind: "text", text: value });
const link = (href, label = href) => ({ kind: "link", href, children: [text(label)] });

test("release notes keep headings, paragraphs and lists", () => {
  const blocks = parseReleaseNotes([
    "Image Studio v1.3.6 修复了拖出问题。[#55](https://github.com/RoseKhlifa/Image-Studio/issues/55)",
    "",
    "## 下载 / Downloads ##",
    "",
    "- Windows 用户可下载[通用安装程序](https://example.com/setup.exe)。",
    "  续行也属于这一项",
    "- 校验值见 `SHA256SUMS.txt`",
    "",
    "1. 第一步",
    "2. 第二步",
  ].join("\r\n"));
  assert.deepEqual(blocks.map((block) => block.kind), ["paragraph", "heading", "list", "list"]);
  assert.deepEqual(blocks[0].inlines, [text("Image Studio v1.3.6 修复了拖出问题。"), link("https://github.com/RoseKhlifa/Image-Studio/issues/55", "#55")]);
  assert.deepEqual(blocks[1], { kind: "heading", level: 2, inlines: [text("下载 / Downloads")] });
  assert.equal(blocks[2].ordered, false);
  assert.deepEqual(blocks[2].items[0], [
    text("Windows 用户可下载"),
    link("https://example.com/setup.exe", "通用安装程序"),
    text("。"),
    { kind: "break" },
    text("续行也属于这一项"),
  ]);
  assert.deepEqual(blocks[2].items[1], [text("校验值见 "), { kind: "code", text: "SHA256SUMS.txt" }]);
  assert.equal(blocks[3].ordered, true);
  assert.equal(blocks[3].items.length, 2);
});

test("inline markup, bare links and trailing punctuation", () => {
  assert.deepEqual(parseReleaseNoteInlines("**Full Changelog**: https://github.com/a/b/compare/v1...v2."), [
    { kind: "strong", children: [text("Full Changelog")] },
    text(": "),
    link("https://github.com/a/b/compare/v1...v2"),
    text("."),
  ]);
  assert.deepEqual(parseReleaseNoteInlines("用 *斜体* 和 __粗体__，snake_case_name 不变，2 * 3 * 4 也不变"), [
    text("用 "),
    { kind: "em", children: [text("斜体")] },
    text(" 和 "),
    { kind: "strong", children: [text("粗体")] },
    text("，snake_case_name 不变，2 * 3 * 4 也不变"),
  ]);
});

test("unsafe links and images never become clickable content", () => {
  assert.deepEqual(parseReleaseNoteInlines("[点我](javascript:alert(1)) <b>html</b>"), [text("点我) <b>html</b>")]);
  assert.deepEqual(parseReleaseNoteInlines("![截图](https://example.com/a.png)"), [link("https://example.com/a.png", "截图")]);
  assert.deepEqual(parseReleaseNoteInlines("![](data:image/png;base64,AAAA)"), [text("图片")]);
  assert.deepEqual(parseReleaseNoteInlines("[https://example.com](https://example.com)"), [link("https://example.com/", "https://example.com")]);
});

test("code fences, quotes, alerts, rules and comments", () => {
  const blocks = parseReleaseNotes([
    "<!-- release template -->",
    "> [!NOTE]",
    "> 先备份配置",
    "",
    "---",
    "```",
    "**不是粗体**",
    "```",
  ].join("\n"));
  assert.deepEqual(blocks, [
    { kind: "paragraph", inlines: [text("先备份配置")] },
    { kind: "code", text: "**不是粗体**" },
  ]);
  assert.deepEqual(parseReleaseNotes("   \n\n"), []);
});
