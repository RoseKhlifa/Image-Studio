import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const code = await build({ entryPoints: ["src/lib/streamUpdates.ts"], format: "esm", write: false });
const { streamUpdates } = await import("data:text/javascript;base64," + Buffer.from(code.outputFiles[0].text).toString("base64"));

test("stream updates merge bursts, retain both fields and flush once on settlement", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const seen = [];
  const updates = streamUpdates(patch => seen.push(patch));
  for (let i = 0; i < 100; i++) {
    updates.push({ progress: i });
    updates.push({ lastLogLine: String(i) });
    t.mock.timers.tick(10);
  }
  assert.deepEqual(seen.map(p => p.progress), [0, 24, 49, 74, 99]);
  assert.equal(seen.at(-1).lastLogLine, "99");
  updates.push({ progress: 100 });
  updates.flush();
  assert.deepEqual(seen.at(-1), { progress: 100 });
  t.mock.timers.tick(500);
  assert.equal(seen.length, 6);
});
