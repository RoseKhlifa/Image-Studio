import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

// materializeHistoryItem turns a history item into something the request can
// read from disk. A memory:// path dies with the page, so after an app restart
// "continue editing" must fall back to the full original kept in historyFull.
async function load(fixture) {
  const result = await build({
    entryPoints: ["src/state/studioStore.runtime.ts"],
    bundle: true, write: false, format: "cjs", platform: "node",
    plugins: [{ name: "runtime-fixture", setup(b) {
      b.onResolve({ filter: /\/(host|storage|images|security|studioStore\.streamPreview|workspaceRuntime|historyIndexedDB)(\.ts)?$/ },
        args => ({ path: args.path.split("/").pop().replace(/\.ts$/, ""), namespace: "mock" }));
      b.onResolve({ filter: /wailsjs/ }, args => ({ path: "wails", namespace: "mock" }));
      b.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({
        contents: {
          host: `export const ReadImageAsBase64 = p => fixture.read(p);
                 export const ImportImageFromB64 = (b64, name) => fixture.import(b64, name);
                 export const RegisterImportedImageAsset = async () => ({});
                 export const RegisterMediaAsset = async () => ({});`,
          storage: `export const persistHistoryItem = async item => { fixture.persisted.push(item); };
                    export const loadHistoryFullImage = id => fixture.full(id);`,
          images: `export const base64ToBlob = () => null; export const fullUrlFromImageID = () => "";
                   export const withMediaAssetRef = item => item;`,
          security: `export const suggestedImportNameForHistory = () => "history.png";`,
          "studioStore.streamPreview": `export const currentImageIdForWorkspaceSnapshot = () => null;`,
          workspaceRuntime: `export const normalizeBatchProcessConfig = x => x; export const normalizeLoopGenerationConfig = x => x;`,
          historyIndexedDB: ``,
          wails: ``,
        }[path] ?? "",
        loader: "js",
      }));
    } }],
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", "fixture", result.outputFiles[0].text)(module, module.exports, () => ({}), fixture);
  return module.exports;
}

function fixture(overrides = {}) {
  return {
    persisted: [],
    read: async () => { throw new Error("虚拟图片不存在"); },
    import: async (b64, name) => ({ path: "/data/imports/" + name, previewUrl: "", imageId: "" }),
    full: async () => "",
    ...overrides,
  };
}

test("a dead memory:// path is rebuilt from the stored full image", async () => {
  const f = fixture({ full: async id => (id === "a" ? "FULLB64" : "") });
  const { materializeHistoryItem } = await load(f);
  const patches = [];
  const item = await materializeHistoryItem(
    { id: "a", savedPath: "memory://image/asset-1.png", previewOnly: true },
    { setState: fn => patches.push(fn({ currentImage: null, history: [] })) },
  );
  assert.equal(item.savedPath, "/data/imports/history.png");
  assert.equal(f.persisted.length, 1);
});

test("a dead memory:// path with no stored original explains what to do", async () => {
  const { materializeHistoryItem } = await load(fixture());
  await assert.rejects(
    materializeHistoryItem({ id: "b", savedPath: "memory://image/gone.png" }, { setState: () => {} }),
    /找不到这张图的原图/,
  );
});

test("a readable path and a disk path are returned unchanged", async () => {
  const live = fixture({ read: async () => "OK" });
  const runtime = await load(live);
  const memory = { id: "c", savedPath: "memory://image/live.png" };
  assert.equal(await runtime.materializeHistoryItem(memory, { setState: () => {} }), memory);
  const disk = { id: "d", savedPath: "/sdcard/Pictures/x.png" };
  assert.equal(await runtime.materializeHistoryItem(disk, { setState: () => {} }), disk);
});

test("ReadImageAsBase64 rejects a missing memory:// image instead of throwing", async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), contents: 'export { ReadImageAsBase64 } from "./src/platform/runtime/host";' },
    bundle: true, write: false, format: "cjs", platform: "node", packages: "external",
    define: { "import.meta.env": "{}" },
  });
  globalThis.window ??= {};
  const module = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(module, module.exports, () => ({}));
  let threw = false;
  let promise;
  try { promise = module.exports.ReadImageAsBase64("memory://image/never-registered.png"); } catch { threw = true; }
  assert.equal(threw, false, "must not throw synchronously");
  await assert.rejects(promise, /虚拟图片不存在/);
});

test("Android stream disconnects count as transport errors so auto-retry kicks in", async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), contents: 'export { isTransportishError } from "./src/platform/runtime/remote-kernel/common";' },
    bundle: true, write: false, format: "cjs", platform: "node", packages: "external",
    define: { "import.meta.env": "{}" },
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(module, module.exports, () => ({}));
  const { isTransportishError } = module.exports;
  for (const message of ["EOFException", "java.net.SocketTimeoutException: timeout", "unexpected end of stream on https://x", "SocketException: Connection reset"]) {
    assert.equal(isTransportishError(new Error(message)), true, message);
  }
  assert.equal(isTransportishError(new Error("HTTP 401 invalid api key")), false);
});

test("Android background aborts count as transport errors", async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), contents: 'export { isTransportishError } from "./src/platform/runtime/remote-kernel/common";' },
    bundle: true, write: false, format: "cjs", platform: "node", packages: "external",
    define: { "import.meta.env": "{}" },
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(module, module.exports, () => ({}));
  assert.equal(module.exports.isTransportishError(new Error("Software caused connection abort")), true);
});
