import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// 「保存并测试连接」只测试正在编辑的那条渠道，不能顺手把它设成生图渠道：
// 用户在「分工」里选好的生图 / AI 渠道要保持原样。
const handlers = [
  ["src/platform/windows/workbench/WbUpstreamPage.tsx", "handleSaveAndTest"],
  ["src/components/panel/UpstreamConfigModal.tsx", "handleTest"],
  ["src/platform/android/upstream/useAndroidUpstreamConfig.ts", "handleSaveAndTest"],
];

function functionBody(source, name) {
  const start = source.search(new RegExp(`async function ${name}\\(`));
  assert.notEqual(start, -1, `${name} not found`);
  const open = source.indexOf("{", source.indexOf(")", start));
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(open, i + 1);
  }
  throw new Error(`${name} has no closing brace`);
}

for (const [file, name] of handlers) {
  test(`${file} ${name} tests the edited profile without switching roles`, async () => {
    const body = functionBody(await readFile(new URL(`../${file}`, import.meta.url), "utf8"), name);
    assert.doesNotMatch(body, /setActiveProfile|setAIProfile/);
    assert.match(body, /testAPIKey\(testedId\)/);
  });
}

test("testAPIKey takes a profile id and reads that profile instead of the active one", async () => {
  const source = await readFile(new URL("../src/state/studioStore.ts", import.meta.url), "utf8");
  const start = source.indexOf("testAPIKey: async (profileId?: string) => {");
  assert.notEqual(start, -1);
  const body = source.slice(start, source.indexOf("\n  },", start));
  assert.doesNotMatch(body, /setActiveProfile|setAIProfile|activeProfileId:/);
  assert.match(body, /GetStoredAPIKey\(keyringUserFor\(profile\.id\)\)/);
  // A click event passed straight through is not a profile id.
  assert.match(body, /typeof profileId === "string"/);
});
