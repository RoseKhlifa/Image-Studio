import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

// 「换渠道重试」面板开着时，各渠道的 Key 只读一遍。以前候选列表每次渲染都新建一份，
// 读完 Key 一更新就又读，面板开着就一直在读凭据管理器。
test("换渠道重试面板开着时各渠道的 Key 只读一遍，不会读完又读", async () => {
  const dir = await mkdtemp(`${tmpdir()}/image-studio-retry-choices-`);
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const previousWindow = globalThis.window;
  const reads = [];
  globalThis.window = { go: { backend: { Service: {
    async GetStoredAPIKey(user) {
      reads.push(user);
      return user === "profile:b" ? "sk-b" : "";
    },
  } } } };
  let renderer;
  try {
    await build({
      stdin: {
        contents: `export { useRetryProfileChoices } from "./src/platform/windows/workbench/useRetryProfileChoices.ts";
          export { createElement } from "react";
          export { default as renderer } from "react-test-renderer";`,
        resolveDir: fileURLToPath(new URL("..", import.meta.url)),
      },
      outfile: `${dir}/choices.mjs`, bundle: true, platform: "node", format: "esm",
      loader: { ".css": "empty", ".svg": "dataurl" },
      define: { "import.meta.env": JSON.stringify({ VITE_TARGET_PLATFORM: "windows", PACKAGE_VERSION: "test" }) },
    });
    const { useRetryProfileChoices, createElement, renderer: { create, act } } = await import(pathToFileURL(`${dir}/choices.mjs`));
    const profiles = [
      { id: "a", name: "当前渠道", baseURL: "https://a.invalid" },
      { id: "b", name: "有 Key", baseURL: "https://b.invalid" },
      { id: "c", name: "没 Key", baseURL: "https://c.invalid" },
      { id: "d", name: "没填地址", baseURL: " " },
    ];
    let renders = 0;
    let latest = null;
    function Panel() {
      renders += 1;
      latest = useRetryProfileChoices(profiles, "a", "sk-a");
      return null;
    }
    // 同步 act：打包后的 Node 里 async act 会退回浏览器的 MessageChannel，端口不关进程就不退。
    act(() => { renderer = create(createElement(Panel)); });
    // 等 Key 读完、面板再渲染几轮；以前这段时间里会一直读下去。
    for (let i = 0; i < 30; i++) await delay(2);
    assert.deepEqual(latest.candidates.map((profile) => profile.id), ["b", "c"]);
    assert.deepEqual(latest.keys, { b: true, c: false });
    assert.deepEqual([...reads].sort(), ["profile:b", "profile:c"]);
    assert.ok(renders <= 3, `面板渲染了 ${renders} 次`);
  } finally {
    renderer?.unmount();
    if (hadWindow) globalThis.window = previousWindow;
    else delete globalThis.window;
    await rm(dir, { recursive: true, force: true });
  }
});
