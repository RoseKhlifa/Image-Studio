import assert from "node:assert/strict";
import test from "node:test";

const mod = await import("../src/lib/pngParams.ts");

// 测试这边的 CRC-32 按位现算，不抄实现里的查表法，这样两边能互相对。
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function be32(value) {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function latin1(text) {
  return Array.from(text, (ch) => ch.charCodeAt(0) & 0xff);
}

function utf8(text) {
  return Array.from(Buffer.from(text, "utf8"));
}

/** 拼一个块：长度 + 类型 + 数据 + CRC。declaredLength / badCRC 用来造坏数据。 */
function chunk(type, data, { declaredLength, badCRC } = {}) {
  const body = [...latin1(type), ...data];
  const crc = badCRC ? (crc32(body) ^ 0xffffffff) >>> 0 : crc32(body);
  return [...be32(declaredLength ?? data.length), ...body, ...be32(crc)];
}

// 13 字节的 IHDR：1x1、8 位、真彩色。
const IHDR = chunk("IHDR", [...be32(1), ...be32(1), 8, 2, 0, 0, 0]);

function png(...middle) {
  return new Uint8Array([...SIGNATURE, ...IHDR, ...middle.flat(), ...chunk("IEND", [])]);
}

function iTXtData(keyword, text, { flag = 0, lang = "", translated = "" } = {}) {
  return [...latin1(keyword), 0, flag, 0, ...latin1(lang), 0, ...utf8(translated), 0, ...utf8(text)];
}

function tEXtData(keyword, text) {
  return [...latin1(keyword), 0, ...latin1(text)];
}

const KEYWORD = mod.EMBEDDED_PARAMS_KEYWORD;

test("the keyword matches what the backend writes", () => {
  assert.equal(KEYWORD, "image-studio");
});

test("an uncompressed iTXt chunk round trips, non-ASCII text included", () => {
  const json = '{"v":1,"mode":"generate","prompt":"猫","size":"1024x1024","seed":7}';
  const bytes = png(chunk("iTXt", iTXtData(KEYWORD, json)));
  assert.deepEqual(mod.readEmbeddedImageParams(bytes), {
    v: 1,
    mode: "generate",
    prompt: "猫",
    size: "1024x1024",
    seed: 7,
  });
  assert.equal(mod.readPNGTextChunk(bytes, KEYWORD), json);
});

test("every known field comes back, unknown keys are dropped", () => {
  const params = {
    v: 2,
    mode: "edit",
    prompt: "a cat",
    negativePrompt: "blurry",
    model: "gpt-6-sol",
    size: "1536x1024",
    quality: "high",
    seed: 0,
    outputFormat: "png",
    background: "transparent",
    outputCompression: 80,
    inputFidelity: "high",
    imageStyle: "natural",
    moderation: "low",
  };
  const text = JSON.stringify({ ...params, apiKey: "secret", extra: { deep: true } });
  const got = mod.readEmbeddedImageParams(png(chunk("iTXt", iTXtData(KEYWORD, text))));
  assert.deepEqual(got, params);
  assert.equal("apiKey" in got, false);
  assert.equal("extra" in got, false);
});

test("a tEXt chunk with the keyword also parses", () => {
  const json = '{"mode":"generate","prompt":"a cat","seed":42}';
  const bytes = png(chunk("tEXt", tEXtData(KEYWORD, json)));
  assert.deepEqual(mod.readEmbeddedImageParams(bytes), { mode: "generate", prompt: "a cat", seed: 42 });
});

test("iTXt wins when both chunks carry the keyword", () => {
  const bytes = png(
    chunk("tEXt", tEXtData(KEYWORD, '{"mode":"old"}')),
    chunk("iTXt", iTXtData(KEYWORD, '{"mode":"new"}')),
  );
  assert.deepEqual(mod.readEmbeddedImageParams(bytes), { mode: "new" });
});

test("no chunk, or only another keyword, reads as nothing", () => {
  assert.equal(mod.readEmbeddedImageParams(png()), null);
  const other = png(chunk("iTXt", iTXtData("parameters", '{"mode":"generate"}')));
  assert.equal(mod.readEmbeddedImageParams(other), null);
  // 关键字本身是读得出来的，只是参数读取器不认它。
  assert.equal(mod.readPNGTextChunk(other, "parameters"), '{"mode":"generate"}');
  assert.equal(mod.readPNGTextChunk(other, KEYWORD), null);
});

test("anything that is not a PNG reads as nothing", () => {
  assert.equal(mod.readEmbeddedImageParams(new Uint8Array([1, 2, 3])), null);
  assert.equal(mod.readEmbeddedImageParams(new Uint8Array([])), null);
  // JPEG 的文件头。
  assert.equal(mod.readEmbeddedImageParams(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46])), null);
  // 只有文件头、后面什么都没有。
  assert.equal(mod.readEmbeddedImageParams(new Uint8Array(SIGNATURE)), null);
  // 文件头差一个字节。
  const broken = png(chunk("iTXt", iTXtData(KEYWORD, '{"mode":"generate"}')));
  broken[3] = 0x4f;
  assert.equal(mod.readEmbeddedImageParams(broken), null);
  assert.equal(mod.readEmbeddedImageParams(null), null);
  assert.equal(mod.readEmbeddedImageParams(undefined), null);
  assert.equal(mod.readEmbeddedImageParams("not bytes"), null);
});

test("a chunk whose CRC does not match is thrown away", () => {
  const data = iTXtData(KEYWORD, '{"mode":"generate","seed":1}');
  assert.deepEqual(mod.readEmbeddedImageParams(png(chunk("iTXt", data))), { mode: "generate", seed: 1 });
  assert.equal(mod.readEmbeddedImageParams(png(chunk("iTXt", data, { badCRC: true }))), null);
  assert.equal(mod.readEmbeddedImageParams(png(chunk("tEXt", tEXtData(KEYWORD, "{}"), { badCRC: true }))), null);
});

test("a truncated buffer stops the walk instead of throwing", () => {
  const full = png(chunk("iTXt", iTXtData(KEYWORD, '{"mode":"generate"}')));
  // 从参数块中间切断。
  assert.equal(mod.readEmbeddedImageParams(full.slice(0, SIGNATURE.length + IHDR.length + 14)), null);
  // 每种切法都不许抛。
  for (let cut = 0; cut <= full.length; cut += 1) {
    assert.doesNotThrow(() => mod.readEmbeddedImageParams(full.slice(0, cut)));
  }
  // 长度字段比实际数据长。
  const lying = png(chunk("iTXt", iTXtData(KEYWORD, '{"mode":"generate"}'), { declaredLength: 4096 }));
  assert.equal(mod.readEmbeddedImageParams(lying), null);
});

test("an absurd length or an oversized text section returns promptly", () => {
  const huge = new Uint8Array([...SIGNATURE, ...IHDR, 0xff, 0xff, 0xff, 0xff, ...latin1("iTXt"), 0, 0, 0, 0]);
  assert.equal(mod.readEmbeddedImageParams(huge), null);

  // 2 MiB 的文本，CRC 是对的，被挡下来只能是因为超过了大小上限。
  const big = '{"prompt":"' + "x".repeat(2 * 1024 * 1024) + '"}';
  const bomb = png(chunk("iTXt", iTXtData(KEYWORD, big)));
  const started = Date.now();
  assert.equal(mod.readEmbeddedImageParams(bomb), null);
  assert.ok(Date.now() - started < 2000, "超大文本块应该直接跳过，不去解码");

  // 一堆空块也要在上限处停住。
  const many = [];
  for (let i = 0; i < 20000; i += 1) many.push(chunk("tEXt", tEXtData("pad", "")));
  assert.doesNotThrow(() => mod.readEmbeddedImageParams(png(...many)));
});

test("a compressed iTXt chunk is ignored, we do not inflate", () => {
  const bytes = png(chunk("iTXt", iTXtData(KEYWORD, '{"mode":"generate"}', { flag: 1 })));
  assert.equal(mod.readEmbeddedImageParams(bytes), null);
  assert.equal(mod.readPNGTextChunk(bytes, KEYWORD), null);
});

test("a language tag and a translated keyword do not get in the way", () => {
  const data = iTXtData(KEYWORD, '{"mode":"edit"}', { lang: "zh-CN", translated: "图像工坊" });
  assert.deepEqual(mod.readEmbeddedImageParams(png(chunk("iTXt", data))), { mode: "edit" });
});

test("a chunk with no NUL separator, or a keyword over 79 bytes, is skipped", () => {
  assert.equal(mod.readPNGTextChunk(png(chunk("tEXt", latin1("no-nul-here"))), "no-nul-here"), null);
  const long = "k".repeat(80);
  assert.equal(mod.readPNGTextChunk(png(chunk("tEXt", tEXtData(long, "x"))), long), null);
  // 刚好 79 字节还算合法。
  const ok = "k".repeat(79);
  assert.equal(mod.readPNGTextChunk(png(chunk("tEXt", tEXtData(ok, "x"))), ok), "x");
  // 空关键字读不出东西。
  assert.equal(mod.readPNGTextChunk(png(chunk("tEXt", tEXtData("", "x"))), ""), null);
});

test("chunks after IEND are not read", () => {
  const after = chunk("iTXt", iTXtData(KEYWORD, '{"mode":"generate"}'));
  const bytes = new Uint8Array([...png(), ...after]);
  assert.equal(mod.readEmbeddedImageParams(bytes), null);
});

test("text that is not a JSON object reads as nothing", () => {
  for (const text of ["not json", "", "[1,2,3]", '["a"]', "42", "null", "true", '"a string"', "{", "{}extra"]) {
    const bytes = png(chunk("iTXt", iTXtData(KEYWORD, text)));
    assert.equal(mod.readEmbeddedImageParams(bytes), null, `应该读不出参数：${text}`);
  }
  // 空对象是合法的，只是没有字段。
  assert.deepEqual(mod.readEmbeddedImageParams(png(chunk("iTXt", iTXtData(KEYWORD, "{}")))), {});
});

test("fields with the wrong type are dropped, good ones stay", () => {
  const text = '{"seed":"abc","prompt":123,"mode":"edit"}';
  assert.deepEqual(mod.readEmbeddedImageParams(png(chunk("iTXt", iTXtData(KEYWORD, text)))), { mode: "edit" });

  const messy = JSON.stringify({
    v: "1",
    seed: Number.NaN,
    outputCompression: null,
    size: ["1024x1024"],
    quality: { value: "high" },
    model: "gpt-6-sol",
    prompt: null,
    negativePrompt: undefined,
    moderation: true,
  });
  assert.deepEqual(mod.readEmbeddedImageParams(png(chunk("iTXt", iTXtData(KEYWORD, messy)))), {
    model: "gpt-6-sol",
  });

  // JSON 里 Infinity 写不出来，只有字符串形式，一样不认。
  const infinite = '{"seed":1e999,"v":1}';
  assert.deepEqual(mod.readEmbeddedImageParams(png(chunk("iTXt", iTXtData(KEYWORD, infinite)))), { v: 1 });
});

test("the base64 entry point takes a bare payload or a data URL", () => {
  const bytes = png(chunk("iTXt", iTXtData(KEYWORD, '{"mode":"generate","prompt":"猫","seed":7}')));
  const b64 = Buffer.from(bytes).toString("base64");
  const want = { mode: "generate", prompt: "猫", seed: 7 };
  assert.deepEqual(mod.readEmbeddedImageParamsFromBase64(b64), want);
  assert.deepEqual(mod.readEmbeddedImageParamsFromBase64(`data:image/png;base64,${b64}`), want);
  assert.deepEqual(mod.readEmbeddedImageParamsFromBase64(`DATA:IMAGE/PNG;BASE64,${b64}`), want);
});

test("bad base64 reads as nothing", () => {
  assert.equal(mod.readEmbeddedImageParamsFromBase64("!!!not base64!!!"), null);
  assert.equal(mod.readEmbeddedImageParamsFromBase64(""), null);
  assert.equal(mod.readEmbeddedImageParamsFromBase64("data:image/png;base64,"), null);
  assert.equal(mod.readEmbeddedImageParamsFromBase64(null), null);
  assert.equal(mod.readEmbeddedImageParamsFromBase64(undefined), null);
  assert.equal(mod.readEmbeddedImageParamsFromBase64(42), null);
  // 能解出字节，但不是 PNG。
  assert.equal(mod.readEmbeddedImageParamsFromBase64(Buffer.from("hello").toString("base64")), null);
});

test("random junk never throws", () => {
  let seed = 123456789;
  const next = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  for (let round = 0; round < 300; round += 1) {
    const size = next() % 200;
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i += 1) bytes[i] = next() & 0xff;
    // 一半的样本带上正确的文件头，让它真的走进块循环。
    if (round % 2 === 0) bytes.set(SIGNATURE.slice(0, Math.min(8, size)), 0);
    assert.doesNotThrow(() => mod.readEmbeddedImageParams(bytes));
    assert.doesNotThrow(() => mod.readPNGTextChunk(bytes, KEYWORD));
  }
});
