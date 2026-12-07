import assert from "node:assert/strict";
import test from "node:test";

const restore = await import("../src/lib/embeddedParamsRestore.ts");

test("认得出的参数挑进补丁里", () => {
  const patch = restore.embeddedParamsPatch({
    v: 1,
    mode: "generate",
    prompt: " 一只猫 ",
    negativePrompt: "模糊",
    model: "gpt-image-1",
    size: "1536x1024",
    quality: "high",
    seed: 42,
    outputFormat: "png",
    background: "transparent",
    outputCompression: 80,
    inputFidelity: "high",
    imageStyle: "vivid",
    moderation: "low",
  });
  assert.deepEqual(patch, {
    prompt: "一只猫",
    negativePrompt: "模糊",
    size: "1536x1024",
    quality: "high",
    seed: 42,
    outputFormat: "png",
    background: "transparent",
    outputCompression: 80,
    inputFidelity: "high",
    imageStyle: "vivid",
    moderation: "low",
  });
  // 模式和模型不进补丁：这两样不自动切。
  assert.equal("mode" in patch, false);
  assert.equal("model" in patch, false);
  assert.equal(restore.hasRestorableParams(patch), true);
});

test("白名单外的值一律忽略", () => {
  const patch = restore.embeddedParamsPatch({
    size: "999999x1",
    quality: "ultra",
    background: "rainbow",
    inputFidelity: "medium",
    imageStyle: "anime",
    moderation: "strict",
    outputFormat: "tiff",
  });
  assert.deepEqual(patch, {});
  assert.equal(restore.hasRestorableParams(patch), false);
});

test("尺寸只认 auto 和 宽x高", () => {
  assert.equal(restore.embeddedParamsPatch({ size: "auto" }).size, "auto");
  assert.equal(restore.embeddedParamsPatch({ size: "1024x1024" }).size, "1024x1024");
  // 自定义但格式合法的尺寸也放过（用户可能存过别的比例）。
  assert.equal(restore.embeddedParamsPatch({ size: "1280x720" }).size, "1280x720");
  for (const bad of ["0x0", "1024*1024", "1024x", "x1024", "abc", "-1x5", "1024x1024x2", ""]) {
    assert.equal(restore.embeddedParamsPatch({ size: bad }).size, undefined, `size ${bad}`);
  }
});

test("数字字段挡住越界和非数字", () => {
  assert.equal(restore.embeddedParamsPatch({ seed: 7 }).seed, 7);
  // 小数取整。
  assert.equal(restore.embeddedParamsPatch({ seed: 7.6 }).seed, 8);
  assert.equal(restore.embeddedParamsPatch({ seed: -1 }).seed, undefined);
  assert.equal(restore.embeddedParamsPatch({ seed: Infinity }).seed, undefined);
  assert.equal(restore.embeddedParamsPatch({ seed: NaN }).seed, undefined);
  assert.equal(restore.embeddedParamsPatch({ outputCompression: 100 }).outputCompression, 100);
  assert.equal(restore.embeddedParamsPatch({ outputCompression: 101 }).outputCompression, undefined);
  assert.equal(restore.embeddedParamsPatch({ outputCompression: -5 }).outputCompression, undefined);
});

test("超长提示词不往输入框里灌", () => {
  const huge = "猫".repeat(30000);
  assert.equal(restore.embeddedParamsPatch({ prompt: huge }).prompt, undefined);
  assert.equal(restore.embeddedParamsPatch({ negativePrompt: huge }).negativePrompt, undefined);
});

test("反向词允许被清空，提示词不会变成空串", () => {
  // 图里明确写了空反向词：照着清掉。
  assert.equal(restore.embeddedParamsPatch({ negativePrompt: "   " }).negativePrompt, "");
  // 空提示词当没写，别把输入框清了。
  assert.equal("prompt" in restore.embeddedParamsPatch({ prompt: "   " }), false);
});

test("空参数和坏参数都得到空补丁", () => {
  assert.deepEqual(restore.embeddedParamsPatch(null), {});
  assert.deepEqual(restore.embeddedParamsPatch(undefined), {});
  assert.deepEqual(restore.embeddedParamsPatch({}), {});
  assert.equal(restore.hasRestorableParams({}), false);
});

test("模型不一样时给一句话，一样就不啰嗦", () => {
  assert.match(restore.modelMismatchNote({ model: "gpt-image-1" }, "nano-banana"), /gpt-image-1/);
  assert.match(restore.modelMismatchNote({ model: "gpt-image-1" }, "nano-banana"), /没有替你切换模型/);
  assert.equal(restore.modelMismatchNote({ model: "gpt-image-1" }, "gpt-image-1"), "");
  assert.equal(restore.modelMismatchNote({ model: " gpt-image-1 " }, "gpt-image-1"), "");
  // 图里没记模型时什么都不说。
  assert.equal(restore.modelMismatchNote({}, "gpt-image-1"), "");
  assert.equal(restore.modelMismatchNote(null, "gpt-image-1"), "");
});
