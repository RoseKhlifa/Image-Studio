import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { buildPresetPatch } from "../src/lib/presets.ts";
import { normalizeLoopGenerationConfig } from "../src/state/workspaceRuntime.ts";
import { buildReferenceResolutionSizeSelection } from "../src/components/panel/sizeCapabilities.ts";

// Substitute the store subscription only. Exercise the production selectors and handlers.
const bundle = await build({
  entryPoints: ["src/platform/android/ui/params/useParameters.ts"],
  bundle: true, write: false, platform: "node", format: "cjs",
  plugins: [{ name: "parameters", setup(builder) {
    builder.onResolve({ filter: /\/(studioStore|useStudioFields)$/ }, args => ({ path: args.path, namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: `
      export const useStudioFields = () => state;
      export const useStudioStore = { getInitialState: () => defaults };
    ` }));
  }}],
});
const defaults = {
  imageModelID: "gpt-image-2", apiMode: "responses", requestPolicy: "openai",
  sources: [], customAspectRatios: [], size: "auto", quality: "auto", batchCount: 2,
  loopGeneration: normalizeLoopGenerationConfig({}), editAutoAspectResolution: "",
  outputFormat: "png", background: "auto", negativePrompt: "", moderation: "low",
};
function fixture(overrides = {}) {
  const state = { ...defaults, ...overrides, setField(key, value) { state[key] = value; } };
  const read = new Function("module", "state", "defaults", bundle.outputFiles[0].text + "\nreturn module.exports.useParameters;")({}, state, defaults);
  return { state, read };
}

test("chat picker exits auto, keeps the app presets at 2K and shows exact pixels", () => {
  const { read, state } = fixture();
  assert.equal(read().sizeLabel, "自动");
  assert.deepEqual(read().aspects.map(a => a.auto ? "auto" : a.label), ["auto", "1:1", "2:3", "9:16", "3:2", "16:9"]);
  for (const label of ["2:3", "3:2", "1:1"]) {
    read().selectAspect(read().aspects.find(a => a.label === label).value);
    read().selectResolution("2k");
    assert.equal(read().sizeLabel, label + " · 2K");
  }
  assert.equal(state.size, "2048x2048");
  assert.deepEqual(state.customAspectRatios, []);
  state.size = "1200x1008";
  assert.equal(read().activeAspect, null);
  assert.equal(read().sizeLabel, "1200×1008");
  assert.equal(read().advancedCount, 1);
  read().selectResolution("auto");
  assert.equal(state.size, "auto");
});

test("follow uses the first attachment and stops when it is removed", () => {
  const { read, state } = fixture({ sources: [{ previewWidth: 900, previewHeight: 1600 }] });
  read().toggleFollow();
  read().selectResolution("2k");
  assert.equal(read().sizeLabel, "跟随源图 · 2K");
  assert.equal(state.editAutoAspectResolution, "2k");
  const expected = buildReferenceResolutionSizeSelection("2k", { width: 900, height: 1600 }, state);
  assert.equal(read().pixelLabel, expected.replace("x", " × "));
  state.sources = [];
  assert.equal(read().following, false);
  assert.equal(read().sizeLabel, "自动");
});

test("model changes hide unsupported sizes and quality without overwriting preset fields", () => {
  const { read, state } = fixture({ size: "2048x2048", quality: "high" });
  state.imageModelID = "dall-e-2";
  assert.deepEqual(read().resolutions, ["256", "512", "1k"]);
  assert.equal(read().precise, false);
  assert.equal(read().custom, false);
  assert.equal(read().quality, "auto");
  assert.equal(read().pixelLabel, "256 × 256");
  state.imageModelID = "gpt-image-2";
  assert.equal(read().quality, "high");
  assert.equal(read().activeResolution, "2k");
});

test("hidden preset options contribute to the chip and GIF fields stay in bounds", () => {
  const { read, state } = fixture();
  for (const [raw, count, duration] of [[1, 2, 20], [3000, 16, 2000]]) {
    const patch = buildPresetPatch({ ...defaults, negativePrompt: "文字", background: "opaque",
      outputFormat: "gif", frameCount: raw, frameDurationMs: raw }, state);
    Object.assign(state, patch);
    assert.equal(read().advancedCount, 3);
    assert.equal(read().frameCount, count);
    assert.equal(read().frameDurationMs, duration);
  }
});

test("loop generation replaces batch count at both limits", () => {
  const { read, state } = fixture();
  for (const [totalCount, expected] of [[0, 1], [100, 99]]) {
    state.loopGeneration = normalizeLoopGenerationConfig({ enabled: true, totalCount });
    assert.equal(read().countLabel, `循环 ${expected} 张`);
    assert.equal(read().advancedCount, 1);
  }
  state.loopGeneration = defaults.loopGeneration;
  assert.equal(read().countLabel, "2 张");
});
