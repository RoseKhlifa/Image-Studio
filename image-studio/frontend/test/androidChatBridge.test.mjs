import assert from "node:assert/strict";
import test from "node:test";
import { chatBridge, subscribeChatInsets } from "../src/platform/android/chatBridge.ts";

test.beforeEach(() => { globalThis.window = {}; });
test.afterEach(() => { delete globalThis.window; });

function shell(result, capabilities = { v: 1, multiPick: true }) {
  const calls = [];
  window.AndroidImageStudio = {
    invoke(id, method, args) {
      calls.push([method, JSON.parse(args)]);
      const response = method === "ChatCapabilities" ? capabilities : result;
      if (response instanceof Error) window.__imageStudioNativeReject(id, response.message);
      else window.__imageStudioNativeResolve(id, response);
    },
  };
  return calls;
}

test("missing and legacy shells fall back only at capability detection", async () => {
  assert.equal(await chatBridge.pick(), null);
  const calls = shell(null, new Error("unsupported"));
  assert.equal(await chatBridge.pick(), null);
  assert.deepEqual(calls, [["ChatCapabilities", []]]);
  shell(new Error("busy"));
  await assert.rejects(chatBridge.pick(), /busy/);
});

test("partial imports keep order and never use previews as originals", async () => {
  const first = { path: "/b", name: "b", size: 2 };
  const second = { path: "/a", name: "a", size: 5 };
  const calls = shell({ items: [{ ...first, previewB64: "AA==" }, second], failed: 2 });
  const failures = [];
  assert.deepEqual(await chatBridge.pick(n => failures.push(n)), [
    { ...first, previewUrl: "data:image/jpeg;base64,AA==" }, second,
  ]);
  assert.deepEqual(calls, [["ChatCapabilities", []], ["OpenReferenceImages", [{ max: 9 }]]]);
  assert.deepEqual(failures, [2]);
});

test("cancel returns an empty selection", async () => {
  shell({ items: [], failed: 0 });
  assert.deepEqual(await chatBridge.pick(assert.fail), []);
});

test("out-of-order cleanup restores the original back hook", () => {
  const original = window.__imageStudioChatBack = () => false;
  const first = chatBridge.bind(() => false);
  const second = chatBridge.bind(() => true);
  first();
  assert.equal(window.__imageStudioChatBack({ v: 1, id: "1" }), true);
  second();
  second();
  assert.equal(window.__imageStudioChatBack, original);
});

test("insets initialize from capabilities unless a fresher push arrived", async () => {
  const insets = { top: 1, bottom: 2, left: 0, right: 0, imeVisible: false };
  shell(null, { v: 1, insets });
  const seen = [];
  const listen = () => subscribeChatInsets(value => seen.push(value));
  const stop = listen();
  await new Promise(setImmediate);
  stop();
  const again = listen();
  const current = { ...insets, imeVisible: true };
  window.__imageStudioChatInsets(current);
  await new Promise(setImmediate);
  again();
  assert.deepEqual(seen, [insets, current]);
  assert.equal(window.__imageStudioChatInsets, undefined);
});
