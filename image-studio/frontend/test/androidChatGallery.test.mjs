import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { build } from "esbuild";
import React from "react";
import { act, create } from "react-test-renderer";

const fixture = {};
const mocks = {
  studioStore:
    "export const useStudioStore=Object.assign(fn=>fn(fixture.store),{getState:()=>fixture.store})",
  context: "export const usePlatform=()=>({})",
  Modal: "export const Modal=p=>p.children",
  host: "export const canRevealFile=()=>false,RevealFile=()=>{},ReadTextFile=()=>{}",
  images: "export const historyFullSrc=()=>'',historyPreviewSrc=()=>'',useBlobURL=()=>null",
};
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: ["library/Gallery", "library/AppearanceSettings", "library/filters", "contracts", "themeColors"]
      .map((file) => 'export * from "./src/platform/android/ui/' + file + '"')
      .join("\n"),
  },
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  packages: "external",
  jsx: "automatic",
  loader: { ".css": "empty", ".png": "empty", ".jpg": "empty" },
  plugins: [
    {
      name: "fixture",
      setup(b) {
        b.onResolve({ filter: /\/(studioStore|context|Modal|host|images)$/ }, (args) => ({
          path: args.path.split("/").pop(),
          namespace: "fixture",
        }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({ contents: mocks[args.path] }));
      },
    },
  ],
});
const mod = { exports: {} };
new Function("module", "exports", "require", "fixture", bundle.outputFiles[0].text)(
  mod,
  mod.exports,
  (id) => (id === "lucide-react" ? new Proxy({}, { get: () => "icon" }) : createRequire(import.meta.url)(id)),
  fixture,
);
const { dayLabel, Gallery, ChatContext, AppearanceSettings, readThemeColor, contrast, customTheme } =
  mod.exports;
const h = React.createElement;
globalThis.window = { confirm: () => true, clearTimeout };
const button = (root, label) => root.findAllByType("button").find((b) => b.children.includes(label));
const click = (root, label) =>
  act(async () => {
    await button(root, label).props.onClick();
  });
const works = Array.from({ length: 37 }, (_, i) => ({
  id: String(i),
  prompt: "画" + i,
  createdAt: Date.now(),
  imageId: "test",
}));
async function render(scope, chat, actions = {}, list = {}) {
  let tree;
  fixture.store = {};
  await act(async () => {
    tree = create(
      h(ChatContext.Provider, { value: { chat, nav: { home() {} } } }, h(Gallery, { scope, actions })),
      { createNodeMock: () => list },
    );
  });
  return tree;
}
test("calendar days use local midnight", () => {
  const now = new Date(2025, 0, 1, 0, 1);
  assert.equal(dayLabel(+now, now), "今天");
  assert.equal(dayLabel(+now - 120000, now), "昨天");
  assert.equal(dayLabel(+new Date(2024, 11, 30), now), "更早");
});
test("paging, deletion fallback, cache restoration and out-of-order filters", async () => {
  const offsets = [];
  let rows = works.slice();
  let resolve;
  const chat = {
    revision: 1,
    query: async (q) => {
      offsets.push(q.offset);
      if (q.keyword === "old") return new Promise((r) => (resolve = r));
      const data = q.mode === "edit" ? rows.slice(-1) : rows;
      return { items: data.slice(q.offset, q.offset + q.limit), total: data.length, complete: true };
    },
  };
  const tree = await render("all", chat);
  const root = tree.root;
  await click(root, "全部");
  await click(root, "加载更多");
  assert.deepEqual(offsets, [0, 36]);
  assert.equal(root.findAllByProps({ "aria-label": "更多" }).length, 37);
  await click(root, "多选");
  await act(async () => root.findByProps({ "aria-label": "画36" }).props.onClick({ detail: 1 }));
  const scroll = root.findByProps({ className: "isc-gallery-list" });
  scroll.props.onScroll({ currentTarget: { scrollTop: 206 } });
  act(() => tree.unmount());
  const list = {};
  const again = await render("all", chat, {}, list);
  assert.equal(list.scrollTop, 206);
  const r = again.root;
  assert.equal(r.findByProps({ "aria-label": "画36" }).props["aria-pressed"], true);
  fixture.store.deleteHistoryItems = async (ids) => {
    rows = rows.filter((i) => !ids.includes(i.id));
  };
  await act(async () => {
    await r
      .findAllByType("button")
      .find((b) => b.children.includes("删除选中（"))
      .props.onClick();
  });
  assert.equal(r.findAllByProps({ "aria-label": "更多" }).length, 36);
  const search = (keyword) =>
    act(async () => {
      r.findByType("input").props.onChange({ target: { value: keyword } });
    });
  await search("old");
  await search("new");
  await click(r, "图生图");
  await act(async () => resolve({ items: works, total: 37, complete: true }));
  assert.equal(r.findByProps({ role: "status" }).children.join(""), "1 张");
  act(() => again.unmount());
});
test("archive hides mutations and gates edit on activation", async () => {
  const log = [];
  const tree = await render(
    "archive",
    {
      query: async (q) => {
        assert.equal(q.scope, "archive");
        return { items: works.slice(0, 1), total: 1, complete: true };
      },
      activate: async () => {
        log.push("activate");
        return log.length === 2;
      },
    },
    { edit: async () => log.push("edit") },
  );
  for (let i = 0; i < 2; i++) {
    await act(async () => tree.root.findByProps({ "aria-label": "更多" }).props.onClick());
    for (const label of ["删除", "多选", "加星标", "用这组参数重新生成"])
      assert.equal(button(tree.root, label), undefined);
    await click(tree.root, "接着改");
  }
  assert.deepEqual(log, ["activate", "activate", "edit"]);
  act(() => tree.unmount());
});
test("preview is local until confirmation and custom tones stay readable", async () => {
  globalThis.document = { documentElement: { classList: { contains: () => false } } };
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
  };
  const storage = new Map();
  globalThis.localStorage = { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) };
  fixture.store = { theme: "system", fontScale: 1 };
  let tree;
  const vars = {};
  act(() => {
    tree = create(h(AppearanceSettings, { onClose() {} }), {
      createNodeMock: () => ({ style: { setProperty: (k, v) => (vars[k] = v) } }),
    });
  });
  await click(tree.root, "雾蓝");
  assert.equal(vars["--isc-t"], "#3d5a80");
  assert.equal(readThemeColor().id, "ink");
  await click(tree.root, "确认主题色");
  assert.equal(readThemeColor().id, "mist");
  for (const hex of ["#ffffff", "#000000", "#ff00ff", "#808080"]) {
    const { light, dark } = customTheme(hex);
    for (const tone of [light, dark]) assert.ok(contrast(tone.color, tone.on) >= 4.5);
  }
  act(() => tree.unmount());
});
