import assert from "node:assert/strict";
import test from "node:test";
import { buildAgentContext } from "../src/state/androidAgentContext.ts";
import { applyAgentRules } from "../src/state/androidAgentRules.ts";
import { requestAgentJSON, AgentError } from "../src/lib/agentTransport.ts";

const turns = Array.from({ length: 11 }, (_, i) => ({
  prompt: "prompt#" + i,
  userText: "words#" + i,
  status: "done",
  failures: {},
  results: [{ id: "cat" + i, size: "1152x2048", quality: "medium", styleTag: "anime" }],
}));
test("context keeps original numbering, likes, parent and eight detailed turns", () => {
  const { text, images } = buildAgentContext(turns, {
    now: 0,
    selected: "cat9",
    attachments: [{ originHistoryId: "cat8" }, {}, {}],
  });
  assert.match(text, /第 10 轮 · 图 1=cat9（喜欢）/);
  assert.match(text, /第 4 轮 · 图 1=cat3/);
  assert.match(text, /9:16 · 2K · medium · 1 张 · anime/);
  assert.doesNotMatch(text, /words#2|prompt#0/);
  assert.match(text, /words#0/);
  assert.match(text, /prompt#2/);
  assert.match(text, /主图）cat8/);
  assert.equal(images.length, 3);
  assert.equal(images[0].id, "cat10");
});
test("context drops oldest before truncating recent text and can disable thumbnails", () => {
  const { text, images } = buildAgentContext(
    turns.map((t) => ({ ...t, prompt: "a".repeat(8000) })),
    { now: 0, attachments: [{}], includeImages: false },
  );
  assert.ok(text.length <= 6000);
  assert.match(text, /words#10/);
  assert.doesNotMatch(text, /words#9/);
  assert.deepEqual(images, []);
});
const reply = {
  action: "edit",
  base: "第 2 轮 · 图 1",
  prompt: "猫",
  summary: "水彩猫",
  suggestions: ["a", "b", "c"],
  params: { ratio: "9:16", resolution: "2K", quality: "high", count: 7, style: "anime" },
};
test("manual overrides survive model choices and count is capped", () => {
  const result = applyAgentRules(reply, turns, { ratio: true, quality: true });
  assert.equal(result.item.id, "cat1");
  assert.deepEqual(result.params, { ...reply.params, ratio: null, quality: null, count: 4 });
});
test("unknown base generates and invalid style rejected", () => {
  assert.equal(applyAgentRules({ ...reply, base: "missing" }, turns).action, "generate");
  assert.throws(() => applyAgentRules({ ...reply, params: { ...reply.params, style: "blah" } }, turns));
});
test("ask cannot submit a draw", () => {
  const ask = { action: "ask", question: "哪张", choices: ["第一张"] };
  assert.deepEqual(applyAgentRules({ ...reply, ...ask }, turns), ask);
});

const request = {
  baseURL: "https://example.org",
  apiKey: "fake",
  model: "example",
  instructions: "test",
  input: "test",
  schema: {},
};
const events = (output = "{}", done = true) =>
  new Response(
    "data: " +
      JSON.stringify({ type: "response.output_text.delta", delta: output }) +
      "\r\n\r\n" +
      (done ? 'data: {"type":"response.completed"}\n\n' : ""),
  );
function harness(t, first) {
  const delays = [],
    status = [],
    controller = new AbortController();
  const timeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, ms) => {
    if (ms !== 20000) delays.push(ms);
    return timeout(fn, 0);
  });
  const mock = t.mock.method(globalThis, "fetch", (url, init) => {
    assert.equal(url, "https://example.org/v1/responses");
    assert.equal(JSON.parse(init.body).text.format.strict, true);
    return mock.mock.callCount() === 0 ? first(init.signal) : events();
  });
  return {
    controller,
    delays,
    status,
    mock,
    run: () => requestAgentJSON(request, { signal: controller.signal, onStatus: (s) => status.push(s) }),
  };
}
for (const [name, first] of Object.entries({
  502: () => new Response("", { status: 502 }),
  "truncated SSE": () => events("{}", false),
  "invalid JSON": () => events("invalid"),
  "first-byte timeout": (signal) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
  "Retry-After": () => new Response("", { status: 429, headers: { "Retry-After": "7" } }),
})) {
  test("reconnect after " + name, async (t) => {
    const h = harness(t, first);
    assert.deepEqual(await h.run(), {});
    assert.deepEqual(
      h.status.map((s) => s.phase),
      ["thinking", "reconnecting"],
    );
    assert.equal(h.mock.mock.callCount(), 2);
    if (name === "Retry-After") assert.deepEqual(h.delays, [7000]);
    else assert.ok(h.delays[0] >= 1000 && h.delays[0] <= 1200);
  });
}
test("401 and unknown model are terminal", async (t) => {
  const h = harness(t, () => new Response("", { status: 401 }));
  await assert.rejects(h.run(), (e) => e instanceof AgentError && e.status === 401);
  assert.equal(h.mock.mock.callCount(), 1);
  h.mock.mock.mockImplementation(() => new Response("model_not_found", { status: 502 }));
  await assert.rejects(h.run(), /文字模型/);
  assert.equal(h.mock.mock.callCount(), 2);
});
test("abort interrupts backoff", async (t) => {
  const h = harness(t, () => new Response("", { status: 502 }));
  const result = h.run();
  while (!h.delays.length) await Promise.resolve();
  h.controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  assert.equal(h.mock.mock.callCount(), 1);
});

test("explicit second image wins over a copied liked id even after a single-image turn", () => {
  const pair = { ...turns[0], results: [{ id: "liked" }, { id: "second" }] };
  const result = applyAgentRules({ ...reply, base: "liked" }, [pair, turns[1]], {}, "第二张背景换成海边");
  assert.equal(result.item.id, "second");
});

test("five retries exhaust the budget with exponential backoff and jitter", async (t) => {
  const h = harness(t, () => {});
  h.mock.mock.mockImplementation(() => new Response("", { status: 503 }));
  await assert.rejects(h.run(), (e) => e instanceof AgentError && e.status === 503);
  assert.equal(h.mock.mock.callCount(), 6);
  assert.deepEqual(
    h.status.map((s) => s.attempt),
    [0, 1, 2, 3, 4, 5],
  );
  h.delays.forEach((delay, i) => assert.ok(delay >= 1000 * 2 ** i && delay <= 1200 * 2 ** i));
});

test("stream failure with an unknown model is terminal", async (t) => {
  const h = harness(
    t,
    () => new Response('data: {"type":"response.failed","response":{"error":{"code":"model_not_found"}}}\n\n'),
  );
  await assert.rejects(h.run(), /文字模型/);
  assert.equal(h.mock.mock.callCount(), 1);
});

test("「第一轮的第二张」 picks that turn's image, not the latest turn's", async () => {
  const { numberedImage } = await import("../src/state/androidAgentRules.ts");
  const turn = (id, n) => ({ id, results: Array.from({ length: n }, (_, i) => ({ id: id + i, prompt: id })) });
  const turns = [turn("a", 2), turn("b", 2), turn("c", 1)];
  assert.equal(numberedImage("回到第一轮的第二张，背景换成海边", turns).id, "a1");
  assert.equal(numberedImage("把第2轮第1张改亮一点", turns).id, "b0");
  assert.equal(numberedImage("第二张背景换成海边", turns).id, "b1");
  assert.equal(numberedImage("第五轮的第一张", turns), undefined);
  assert.equal(numberedImage("换成晚上", turns), undefined);
});

test("assistant chat overrides browser auth and passes channel headers to native HTTP", async (t) => {
  const customHeaders = [{ name: "authorization", value: "demo-token" }];
  const run = () => requestAgentJSON({ ...request, customHeaders }, { signal: new AbortController().signal });
  const fetch = t.mock.method(globalThis, "fetch", () => events());
  await run();
  const init = fetch.mock.calls[0].arguments[1];
  assert.equal(new Headers(init.headers).get("Authorization"), "demo-token");
  assert.equal(init.redirect, "error");
  assert.ok(!init.body.includes("demo-token"));
  const previous = globalThis.window;
  const body = await events().text();
  let payload;
  try {
    globalThis.window = { AndroidImageStudio: {
      invoke(id, method, args) {
        payload = JSON.parse(args)[0];
        window.__imageStudioNativeResolve(id, { status: 200, body });
      },
    } };
    await run();
    assert.deepEqual(payload.customHeaders, customHeaders);
    assert.equal(fetch.mock.callCount(), 1);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
