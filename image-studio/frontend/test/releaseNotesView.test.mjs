import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const textOf = (node) => (typeof node === "string" ? node : node.children.map(textOf).join(""));

test("release notes render the safe subset and route links to the callback", async () => {
  const dir = await mkdtemp(`${tmpdir()}/image-studio-release-notes-`);
  try {
    await build({
      stdin: {
        contents: `export { ReleaseNotes } from "./src/components/common/ReleaseNotes.tsx";
          export { createElement } from "react";
          export { default as renderer } from "react-test-renderer";`,
        resolveDir: fileURLToPath(new URL("..", import.meta.url)),
      },
      outfile: `${dir}/notes.mjs`, bundle: true, platform: "node", format: "esm",
    });
    const { ReleaseNotes, createElement, renderer } = await import(pathToFileURL(`${dir}/notes.mjs`));
    const render = (markdown, onOpenLink = () => {}, lang) => {
      let view;
      renderer.act(() => {
        view = renderer.create(createElement(ReleaseNotes, { markdown, onOpenLink, lang }));
      });
      return view;
    };

    const opened = [];
    const view = render([
      "## 新功能",
      "- 支持**应用内更新** [详情](https://example.com/notes)",
      "- 修复 `GIF` 导出",
      "",
      "<script>alert(1)</script>",
      "![截图](https://example.com/shot.png)",
      "[危险](javascript:alert(1))",
    ].join("\n"), (href) => opened.push(href));

    assert.equal(textOf(view.root.findByType("h5")), "新功能");
    const items = view.root.findAllByType("li");
    assert.deepEqual(items.map(textOf), ["支持应用内更新 详情", "修复 GIF 导出"]);
    assert.equal(textOf(items[0].findByType("strong")), "应用内更新");
    assert.equal(textOf(items[1].findByType("code")), "GIF");

    // HTML stays text, images become links, and unsafe links lose their target.
    const paragraph = view.root.findAllByType("p").map(textOf).join("\n");
    assert.match(paragraph, /<script>alert\(1\)<\/script>/);
    assert.equal(view.root.findAllByType("script").length, 0);
    assert.equal(view.root.findAllByType("img").length, 0);
    const links = view.root.findAllByType("a");
    assert.deepEqual(links.map((link) => link.props.href), ["https://example.com/notes", "https://example.com/shot.png"]);
    assert.doesNotMatch(JSON.stringify(view.toJSON()), /javascript:/);

    let prevented = false;
    links[0].props.onClick({ preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true, "links never navigate the app window");
    assert.deepEqual(opened, ["https://example.com/notes"]);
    renderer.act(() => view.unmount());

    const empty = render(" \n<!-- nothing -->\n");
    assert.equal(empty.toJSON(), null);
    renderer.act(() => empty.unmount());

    // Bilingual notes show one language; sub-items render as a nested list
    // under an item whose trailing colon is dropped.
    const bilingual = [
      "## 新功能 / What's new",
      "",
      "- **工作台**：",
      "  - 标题栏放标签页",
      "",
      "- **Workbench**:",
      "  - The title bar holds tabs",
      "",
      "## 下载 / Downloads",
      "",
      "- [Installer](https://example.com/setup.exe)",
    ].join("\n");
    const zh = render(bilingual);
    assert.equal(textOf(zh.root.findByType("h5")), "新功能");
    const zhItem = zh.root.findAllByType("li")[0];
    assert.equal(textOf(zhItem.findByType("strong")), "工作台");
    assert.equal(textOf(zhItem.findByType("ul")), "标题栏放标签页");
    assert.doesNotMatch(textOf(zh.root), /：|Workbench|Installer/);
    renderer.act(() => zh.unmount());

    const en = render(bilingual, () => {}, "en");
    assert.equal(textOf(en.root.findByType("h5")), "What's new");
    assert.deepEqual(en.root.findAllByType("li").map(textOf), ["WorkbenchThe title bar holds tabs", "The title bar holds tabs"]);
    assert.equal(en.root.findAllByType("a").length, 0);
    renderer.act(() => en.unmount());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
