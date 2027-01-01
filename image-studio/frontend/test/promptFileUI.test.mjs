import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const dir = await mkdtemp(tmpdir() + "/prompt-file-");
test.after(() => rm(dir, { recursive: true, force: true }));
await build({
  stdin: {
    contents: `
      import { createElement as h } from "react";
      import { WbImportDialog } from "./src/platform/windows/workbench/WbPromptFile";
      import { usePromptFile } from "./src/components/panel/usePromptFile";
      export { useStudioStore as store } from "./src/state/studioStore";
      export { default as renderer } from "react-test-renderer";
      function Dialog() {
        const file = usePromptFile(true);
        return h("section", {}, file.field, h(WbImportDialog, { file }));
      }
      export const dialog = h(Dialog);`,
    resolveDir: process.cwd(),
  },
  outfile: dir + "/ui.mjs", bundle: true, platform: "node", format: "esm", loader: { ".css": "empty" },
  define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: "windows" }) },
  plugins: [{
    name: "dialog",
    setup(builder) {
      builder.onLoad({ filter: /\/WbDialog\.tsx$/ }, () => ({ contents: "export const WbDialog = ({ children }) => children;" }));
    },
  }],
});
const { store, renderer, dialog } = await import(pathToFileURL(dir + "/ui.mjs"));
const { act } = renderer;

for (const [choice, expected] of [["替换当前提示词", "山\n海"], ["接在后面", "原文\n山\n海"], ["每行一条", "原文"]]) {
  test("工作台文件导入 " + choice, async t => {
    store.setState({ activeWorkspaceId: "a", prompt: "原文", promptLists: {}, pushToast() {} });
    const view = renderer.create(dialog);
    t.after(() => { act(() => view.unmount()); });
    await view.root.findByType("input").props.onChange({ target: { files: [new File(["山\n海"], "demo.txt")] } });
    const buttons = view.root.findAllByType("button");
    assert.equal(buttons.length, 3);
    act(() => { buttons.find(b => b.children.some(c => typeof c === "string" && c.startsWith(choice))).props.onClick(); });
    assert.equal(store.getState().prompt, expected);
    if (choice === "每行一条") assert.deepEqual(store.getState().promptLists.a.lines, ["山", "海"]);
  });
}
