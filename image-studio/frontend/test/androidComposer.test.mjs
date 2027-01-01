import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

async function loadComposer() {
  const dir = await mkdtemp(tmpdir() + "/android-composer-");
  const outfile = dir + "/composer.mjs";
  try {
    await build({
      stdin: {
        contents: `
          export { Composer } from "./src/platform/android/ui/composer/Composer";
          export { ReferenceTray } from "./src/platform/android/ui/composer/ReferenceTray";
          export { ChatContext } from "./src/platform/android/ui/contracts";
          export { createElement as h } from "react";
          export { default as renderer } from "react-test-renderer";
          export { state } from "./src/state/studioStore";
        `,
        resolveDir: fileURLToPath(new URL("..", import.meta.url)),
      },
      outfile, bundle: true, platform: "node", format: "esm", loader: { ".css": "empty" },
      plugins: [{
        name: "composer-fixture",
        setup(builder) {
          builder.onLoad({ filter: /\/ImageServiceSetup\.tsx$/ }, () => ({ contents: `
            import {state} from "../../../../state/studioStore";
            export const ImageServiceSetup = () => null;
            export const openImageServiceSetup = () => state.onOpenSetup?.();
          ` }));
          builder.onLoad({ filter: /\/androidAgent\.ts$/ }, () => ({ contents: `
            import {state} from "./studioStore";
            export const useAgent = Object.assign(fn=>fn({}),{setState(){}});
            export const cancelAgent=()=>{}, shareImages=()=>true, drawIntent=()=>{};
            export const understand = text => state.onUnderstand(text);
          ` }));
          builder.onLoad({ filter: /\/studioStore\.ts$/ }, () => ({ contents: `
            export const state = {};
            export const useStudioStore = Object.assign(fn => fn(state), {getState: () => state});
          ` }));
          builder.onLoad({ filter: /\/studioStore\.images\.ts$/ }, () => ({ contents: `
            export const createImageActions = store => ({
              selectSourceImage: () => store.getState().selectSourceImage(),
              importImageFile: file => store.setState({sources: [...store.getState().sources, file]}),
            });
          ` }));
          builder.onLoad({ filter: /Modal\.tsx$/ }, () => ({ contents: `
            export const Modal = ({children}) => children;
            export const AndroidPromptTemplateModal = () => null;
            export const PromptTemplateManagerModal = () => null;
          ` }));
        },
      }],
    });
    return await import(pathToFileURL(outfile));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const { Composer, ReferenceTray, ChatContext, h, renderer, state } =
  await loadComposer();
const { act } = renderer;

function fixture(t) {
  const calls = [];
  const record = name => (...args) => calls.push([name, ...args]);
  Object.assign(state, {
    onUnderstand: record("understand"), onOpenSetup: record("setup"), sources: [], prompt: "", profiles: [], activeProfileId: "p", apiKey: "", isInferringPrompt: false,
    isOptimizingPrompt: false, activeWorkspaceId: "a", pushToast: record("toast"),
    optimizePrompt: record("optimize"), selectSourceImage: record("legacy"),
    clearSources: record("clear"), removeSource: record("remove"), reorderSources: record("move"),
  });
  const chat = { current: "a", running: new Set(), send: record("send"), append: record("append") };
  const bridge = { pick: async () => [] };
  const nav = { show: record("preview"), close: record("close") };
  let view;
  function render(previewIndex) {
    const tree = h(ChatContext.Provider, { value: { chat, bridge, nav } },
      previewIndex === undefined ? h(Composer, { chips: "1:1" }) : h(ReferenceTray, { previewIndex }));
    act(() => { if (view) view.update(tree); else view = renderer.create(tree); });
  }
  render();
  t.after(() => { act(() => view.unmount()); });
  const input = () => view.root.findByType("textarea").props;
  const button = name => view.root.findAllByType("button").find(b =>
    b.props["aria-label"] === name || b.children.includes(name))?.props;
  const click = name => act(() => { button(name).onClick(); });
  return { calls, chat, bridge, input, button, click, render, view };
}

test("empty, composing and running drafts cannot send", t => {
  const { calls, chat, input, button, click, render } = fixture(t);
  state.profiles = [{ id: "p", baseURL: "https://example.test" }];
  state.apiKey = "sk-test";
  render();
  assert.equal(button("发送").disabled, true);
  state.prompt = "山谷";
  render();
  act(input().onCompositionStart);
  let stopped = false;
  input().onKeyDown({ key: "Enter", nativeEvent: { isComposing: true }, stopPropagation: () => stopped = true });
  assert.ok(stopped);
  click("发送");
  act(input().onCompositionEnd);
  chat.busy = true;
  render();
  click("发送");
  chat.busy = false;
  chat.running.add("a");
  render();
  click("发送");
  chat.running.clear();
  render();
  click("发送");
  assert.deepEqual(calls, [["understand", "山谷"]]);
});

test("reference tray supports paste, remove, clear, preview and promotion", t => {
  const { input, button, calls, click, render } = fixture(t);
  assert.equal(button("清空"), undefined);
  const file = { type: "image/png", path: "a" };
  input().onPaste({ clipboardData: { files: [file] }, preventDefault() {} });
  assert.deepEqual(calls.shift(), ["append", [file]]);
  state.sources = [file, { path: "b" }];
  render();
  click("移除参考图 1");
  click("清空");
  click("预览参考图 2");
  render(1);
  click("设为主图");
  assert.deepEqual(calls, [["remove", 0], ["clear"], ["preview", { kind: "reference", index: 1 }], ["move", 1, 0], ["close"]]);
});

test("only unsupported pickers fall back, partial failures keep successes and stale results are dropped", async t => {
  const { calls, bridge, click, chat, render } = fixture(t);
  async function pick() {
    click("添加图片或提示词");
    click("从相册选图");
    await new Promise(resolve => setImmediate(resolve));
  }
  await pick();
  assert.deepEqual(calls, []);
  bridge.pick = async () => null;
  await pick();
  assert.deepEqual(calls.shift(), ["legacy"]);
  bridge.pick = async partial => { partial(2); return ["a"]; };
  await pick();
  assert.match(calls.shift()[1], /2 张/);
  assert.deepEqual(calls.shift(), ["append", ["a"]]);
  bridge.pick = async () => { chat.current = "b"; render(); return ["late"]; };
  await pick();
  assert.deepEqual(calls, []);
});

test("AI needs a profile and cannot overlap optimization or inference", t => {
  const { calls, click, render } = fixture(t);
  state.prompt = "山谷";
  render();
  click("帮我写");
  assert.equal(calls.shift()[0], "toast");
  state.profiles = [{ id: "p", baseURL: "https://example.test" }];
  for (const field of ["isOptimizingPrompt", "isInferringPrompt"]) {
    state[field] = true;
    render();
    click(field === "isOptimizingPrompt" ? "在写了" : "帮我写");
    state[field] = false;
  }
  render();
  click("帮我写");
  assert.deepEqual(calls, [["optimize"]]);
});

test("unconfigured composer shows banner and opens setup on send without submitting", t => {
  const { calls, click, render } = fixture(t);
  state.prompt = "一只戴帽子的橘猫";
  render();
  click("去连接");
  click("发送");
  assert.deepEqual(calls, [["setup"], ["setup"]]);
  assert.equal(state.prompt, "一只戴帽子的橘猫");
});

test("添加菜单把 Markdown 多行填入提示词，保留撤销", async t => {
  const { view, calls, click } = fixture(t);
  state.setField = (key, value) => { state[key] = value; };
  click("添加图片或提示词");
  const picker = view.root.findByProps({ type: "file" }).props;
  assert.match(picker.accept, /text\/markdown/);
  await picker.onChange({ target: { files: [new File(["# 山\n海"], "a.md")] } });
  assert.equal(state.prompt, "# 山\n海");
  calls.find(([name]) => name === "toast").at(-1).onClick();
  assert.equal(state.prompt, "");
});
