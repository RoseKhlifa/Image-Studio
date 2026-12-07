import assert from "node:assert/strict";
import test from "node:test";

const presets = await import("../src/lib/presets.ts");
const compat = await import("../src/lib/compatState.ts");

const realLocalStorage = globalThis.localStorage;

// compatState 读写 localStorage，和 compatState.test.mjs 用同一套假的。
function installStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  return store;
}

function restoreStorage() {
  globalThis.localStorage = realLocalStorage;
}

const profiles = [
  { id: "p1", name: "草图渠道" },
  { id: "p2", name: "  " },
];

test("绑定渠道 id 的清洗：空白都算不绑定", () => {
  assert.equal(presets.cleanPresetProfileId("p1"), "p1");
  assert.equal(presets.cleanPresetProfileId("  p1  "), "p1");
  assert.equal(presets.cleanPresetProfileId(""), undefined);
  assert.equal(presets.cleanPresetProfileId("   "), undefined);
  assert.equal(presets.cleanPresetProfileId(undefined), undefined);
  assert.equal(presets.cleanPresetProfileId(null), undefined);
  assert.equal(presets.cleanPresetProfileId(7), undefined);
});

test("找预设绑的那条渠道，删掉了就是 null", () => {
  assert.deepEqual(presets.presetBoundProfile({ profileId: "p1" }, profiles), profiles[0]);
  assert.equal(presets.presetBoundProfile({ profileId: "gone" }, profiles), null);
  assert.equal(presets.presetBoundProfile({}, profiles), null);
  // 绑了但渠道不在了，和没绑不是一回事：应用时要说一声。
  assert.equal(presets.presetProfileMissing({ profileId: "gone" }, profiles), true);
  assert.equal(presets.presetProfileMissing({ profileId: "p1" }, profiles), false);
  assert.equal(presets.presetProfileMissing({}, profiles), false);
});

test("标签上显示的渠道名", () => {
  assert.equal(presets.presetProfileLabel({ profileId: "p1" }, profiles), "草图渠道");
  // 没名字的渠道。
  assert.equal(presets.presetProfileLabel({ profileId: "p2" }, profiles), "未命名渠道");
  // 没绑定就不显示。
  assert.equal(presets.presetProfileLabel({}, profiles), "");
  assert.equal(presets.presetProfileLabel({ profileId: "" }, profiles), "");
  assert.equal(presets.presetProfileLabel({ profileId: "gone" }, profiles), "渠道已删除");
});

test("绑定渠道不影响「当前参数正好等于哪条预设」", () => {
  const snapshot = {
    size: "1024x1024", quality: "high", outputFormat: "png", negativePrompt: "",
    background: "auto", outputCompression: 80, inputFidelity: "auto", imageStyle: "default",
    moderation: "auto", batchCount: 1, styleTag: "", editAutoAspectResolution: "",
  };
  const bare = { id: "a", name: "甲", ...snapshot };
  const bound = { id: "b", name: "乙", ...snapshot, profileId: "p1" };
  // 参数一样就算匹配，绑没绑渠道都一样（绑定不是参数）。
  assert.equal(presets.presetMatchesSnapshot(bare, snapshot), true);
  assert.equal(presets.presetMatchesSnapshot(bound, snapshot), true);
  // 应用预设时下发的那组参数里不含绑定渠道，渠道是单独切的。
  assert.equal("profileId" in presets.buildPresetPatch(bound, snapshot), false);
});

test("存成预设时带上绑定渠道", () => {
  const snapshot = {
    size: "1024x1024", quality: "high", outputFormat: "png", negativePrompt: "",
    background: "auto", outputCompression: 80, inputFidelity: "auto", imageStyle: "default",
    moderation: "auto", batchCount: 2, styleTag: "", editAutoAspectResolution: "",
  };
  // buildPresetFromSnapshot 只管参数，绑定是 store 另外塞进去的，所以这里不该有。
  assert.equal("profileId" in presets.buildPresetFromSnapshot("甲", "id1", snapshot), false);
});

test("导入导出和清洗都带着绑定渠道，旧数据照常读", () => {
  const raw = [
    { id: "a", name: "草图档", size: "1024x1024", quality: "low", negativePrompt: "", batchCount: 1, profileId: " p1 " },
    // 旧预设没有这个字段。
    { id: "b", name: "终稿档", size: "1024x1024", quality: "high", negativePrompt: "", batchCount: 1 },
    // 坏数据：不是字符串、空字符串，都当不绑定。
    { id: "c", name: "丙", size: "1024x1024", quality: "high", negativePrompt: "", batchCount: 1, profileId: 42 },
    { id: "d", name: "丁", size: "1024x1024", quality: "high", negativePrompt: "", batchCount: 1, profileId: "" },
  ];
  const store = installStorage();
  try {
    const applied = compat.applyConfigSnapshot({ schemaVersion: 1, settings: { presets: raw } });
    assert.deepEqual(
      applied.settings.presets.map((preset) => [preset.id, preset.profileId]),
      [["a", "p1"], ["b", undefined], ["c", undefined], ["d", undefined]],
    );
    // 落进 localStorage 的也带着绑定（启动时从这里读回来）。
    const stored = JSON.parse(store.get("gptcodex.presets"));
    assert.equal(stored[0].profileId, "p1");
    assert.equal(stored[1].profileId, undefined);

    // 导出再导入一圈，绑定还在。
    const roundTrip = compat.applyConfigSnapshot(
      JSON.parse(JSON.stringify({ schemaVersion: 1, settings: { presets: applied.settings.presets } })),
    );
    assert.equal(roundTrip.settings.presets[0].profileId, "p1");
    assert.equal(roundTrip.settings.presets[1].profileId, undefined);
  } finally {
    restoreStorage();
  }
});
