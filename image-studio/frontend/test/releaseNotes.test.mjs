import assert from "node:assert/strict";
import test from "node:test";

const {
  buildReleaseNotesView,
  parseReleaseNotes,
  parseReleaseNoteInlines,
  splitBilingualText,
  trimTrailingColon,
} = await import("../src/lib/releaseNotes.ts");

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
  assert.deepEqual(blocks[2].items[0].inlines, [
    text("Windows 用户可下载"),
    link("https://example.com/setup.exe", "通用安装程序"),
    text("。"),
    { kind: "break" },
    text("续行也属于这一项"),
  ]);
  assert.deepEqual(blocks[2].items[1].inlines, [text("校验值见 "), { kind: "code", text: "SHA256SUMS.txt" }]);
  assert.deepEqual(blocks[2].items[1].children, []);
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

const labels = (items) => items.map((item) => ({
  text: item.inlines.map((inline) => (inline.kind === "break" ? "\n" : inline.text ?? inline.children.map((child) => child.text).join(""))).join(""),
  children: labels(item.children),
}));

test("indented items nest under the item above them", () => {
  const [list, after] = parseReleaseNotes([
    "- **工作台**：",
    "  - 标题栏放标签页",
    "    续行",
    "  - 参数栏",
    "    - 第三层",
    "- 新字体",
    "1. 换成有序列表就另起一个",
  ].join("\n"));
  assert.deepEqual(labels(list.items), [
    {
      text: "工作台：",
      children: [
        { text: "标题栏放标签页\n续行", children: [] },
        { text: "参数栏", children: [{ text: "第三层", children: [] }] },
      ],
    },
    { text: "新字体", children: [] },
  ]);
  assert.equal(after.ordered, true);
});

test("bilingual headings and links split at a spaced slash only", () => {
  assert.deepEqual(splitBilingualText("新功能 / What's new"), { zh: "新功能", en: "What's new" });
  assert.deepEqual(splitBilingualText("源码与验证 / Source and validation"), { zh: "源码与验证", en: "Source and validation" });
  assert.equal(splitBilingualText("What's new"), null);
  assert.equal(splitBilingualText("见 a/b 路径"), null);
  assert.equal(splitBilingualText("宽 / 高"), null);
});

const BILINGUAL_NOTES = [
  "Image Studio v1.5.0 换上了新的界面。",
  "",
  "Image Studio v1.5.0 gets a new interface.",
  "",
  "## 新功能 / What's new",
  "",
  "- **三栏工作台**：",
  "  - 标题栏放标签页",
  "- 新字体",
  "",
  "- **Three-pane workbench**:",
  "  - The title bar holds tabs",
  "- New fonts",
  "",
  "## 修复 / Fixes",
  "",
  "- 按 `Esc` 不再取消生成",
  "- Escape no longer cancels a run",
  "",
  "## 说明 / Notes",
  "",
  "- 只有中文的一节，英文版也显示它。[完整变更 / Full changelog](https://example.com/c)",
  "",
  "## 下载 / Downloads",
  "",
  "- [Windows installer](https://example.com/setup.exe)",
  "",
  "## 源码与验证 / Source and validation",
  "",
  "GitHub Actions 从正式标签构建了此版本。",
  "",
  "This release was built by GitHub Actions.",
].join("\n");

const outline = (blocks) => blocks.map((block) => {
  if (block.kind === "heading") return `# ${block.inlines.map((inline) => inline.text).join("")}`;
  if (block.kind === "list") return labels(block.items).map((item) => `- ${item.text}${item.children.map((child) => ` > ${child.text}`).join("")}`).join(" | ");
  if (block.kind === "paragraph") return block.inlines.map((inline) => inline.text ?? `[${inline.children.map((child) => child.text).join("")}]`).join("");
  return block.kind;
});

test("bilingual notes split into a Chinese and an English version", () => {
  const view = buildReleaseNotesView(BILINGUAL_NOTES);
  assert.equal(view.bilingual, true);
  assert.deepEqual(outline(view.zh), [
    "Image Studio v1.5.0 换上了新的界面。",
    "# 新功能",
    "- 三栏工作台： > 标题栏放标签页 | - 新字体",
    "# 修复",
    "- 按 Esc 不再取消生成",
    "# 说明",
    "- 只有中文的一节，英文版也显示它。完整变更",
  ]);
  assert.deepEqual(outline(view.en), [
    "Image Studio v1.5.0 gets a new interface.",
    "# What's new",
    "- Three-pane workbench: > The title bar holds tabs | - New fonts",
    "# Fixes",
    "- Escape no longer cancels a run",
    "# Notes",
    "- 只有中文的一节，英文版也显示它。Full changelog",
  ]);
});

test("Chinese-only notes keep one version and drop release-page sections", () => {
  const view = buildReleaseNotesView([
    "修复了拖出问题。",
    "",
    "## 下载 / Downloads",
    "",
    "- 校验值见 SHA256SUMS.txt",
  ].join("\n"));
  assert.equal(view.bilingual, false);
  assert.equal(view.en, view.zh);
  assert.deepEqual(outline(view.zh), ["修复了拖出问题。"]);
  assert.deepEqual(buildReleaseNotesView("## 下载 / Downloads\n\n- 安装包").zh, []);
});

test("language-only sections stay in their own version", () => {
  const view = buildReleaseNotesView([
    "## 新功能",
    "",
    "- 模型切换",
    "",
    "## What's new",
    "",
    "- Model switcher",
    "",
    "## 代码 / Code",
    "",
    "```",
    "npm test",
    "```",
  ].join("\n"));
  assert.deepEqual(outline(view.zh), ["# 新功能", "- 模型切换", "# 代码", "code"]);
  assert.deepEqual(outline(view.en), ["# What's new", "- Model switcher", "# Code", "code"]);
});

test("a list mixing both languages without a blank line splits by item", () => {
  const view = buildReleaseNotesView("## 修复 / Fixes\n\n- 修好了导出\n- Export works again\n- `#81`");
  assert.deepEqual(outline(view.zh), ["# 修复", "- 修好了导出 | - #81"]);
  assert.deepEqual(outline(view.en), ["# Fixes", "- Export works again | - #81"]);
});

test("a trailing colon goes when sub-items follow", () => {
  assert.deepEqual(trimTrailingColon([{ kind: "strong", children: [text("工作台")] }, text("：")]), [
    { kind: "strong", children: [text("工作台")] },
  ]);
  assert.deepEqual(trimTrailingColon([text("Workbench: ")]), [text("Workbench")]);
  assert.deepEqual(trimTrailingColon([text("没有冒号")]), [text("没有冒号")]);
});
