import test from "node:test";
import assert from "node:assert/strict";
import { normalizeHeaders, mergeHeaders, headerStore, maskHeaders } from "../src/lib/customHeaders.ts";
import { buildUpstreamConfigExportFile, parseUpstreamConfigImportFile } from "../src/lib/upstreamConfigTransfer.ts";

const rows = [{ name: "authorization", value: "demo-token" }];

test("custom headers validate limits, trim and replace default authentication", () => {
  for (const name of ["", "bad name", "Host", "content-length", "Content-Type", "Transfer-Encoding", "Connection", "Upgrade", "Accept-Encoding", "Sec-WebSocket-Test", "A".repeat(129), "Authorization"]) {
    assert.throws(() => normalizeHeaders([...rows, { name, value: "" }]));
  }
  for (const value of ["\na", "a\r", "b".repeat(4097)]) assert.throws(() => normalizeHeaders([{ name: "x", value }]));
  assert.throws(() => normalizeHeaders(Array.from({length: 21}, (_, i) => ({ name: String(i), value: "" }))));
  assert.deepEqual(mergeHeaders({ Authorization: "default" }, [...rows, { name: " Cookie ", value: " demo " }]),
    { authorization: "demo-token", Cookie: "demo" });
  assert.throws(() => mergeHeaders({}, [{name: "Cookie", value: "demo"}], true), /浏览器/);
  assert.equal(maskHeaders("echo demo-token", rows), "echo ***");
});

test("header credentials save, load and delete independently", async () => {
  const slots = new Map();
  const store = headerStore({
    GetStoredAPIKey: async key => slots.get(key),
    SetStoredAPIKey: async (key, value) => slots.set(key, value),
    DeleteStoredAPIKey: async key => slots.delete(key),
  });
  await store.save("demo", rows);
  assert.ok(slots.has("headers:profile:demo"));
  assert.deepEqual(await store.load("demo"), rows);
  await store.remove("demo");
  assert.equal(slots.size, 0);
});

test("channel transfer preserves credentials and accepts old files", () => {
  const data = buildUpstreamConfigExportFile([{ id: "demo", name: "demo", baseURL: "https://demo.example", customHeaders: rows }], "demo", {});
  const read = () => parseUpstreamConfigImportFile(JSON.stringify(data)).profiles[0].customHeaders;
  assert.deepEqual(read(), rows);
  delete data.profiles[0].customHeaders;
  assert.equal(read(), undefined);
});
