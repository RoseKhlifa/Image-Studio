import { test } from "node:test";
import assert from "node:assert/strict";

const { beginOutgoingDrag, currentOutgoingDrag, endOutgoingDrag, trackPageDrags } = await import("../src/lib/outgoingDrag.ts");

test("an outgoing drag is current while it runs and briefly after it ends", () => {
  const item = { id: "a" };
  beginOutgoingDrag(item);
  assert.equal(currentOutgoingDrag(1_000)?.item, item);

  endOutgoingDrag(1_000);
  // A drop event can reach the page after the native drag reports its end.
  assert.equal(currentOutgoingDrag(1_500)?.item, item);
  assert.equal(currentOutgoingDrag(2_300), null);
});

test("starting a new drag forgets the one that just ended", () => {
  beginOutgoingDrag({ id: "old" });
  endOutgoingDrag(5_000);
  beginOutgoingDrag(null);
  assert.equal(currentOutgoingDrag(5_100)?.item, null);
  endOutgoingDrag(5_100);
  assert.equal(currentOutgoingDrag(9_000), null);
});

test("page drags count as outgoing without replacing a native drag's item", () => {
  const target = new EventTarget();
  const stop = trackPageDrags(target);
  try {
    target.dispatchEvent(new Event("dragstart"));
    assert.ok(currentOutgoingDrag());
    assert.equal(currentOutgoingDrag()?.item, null);
    target.dispatchEvent(new Event("dragend"));

    const item = { id: "native" };
    beginOutgoingDrag(item);
    target.dispatchEvent(new Event("dragstart"));
    assert.equal(currentOutgoingDrag()?.item, item);
    target.dispatchEvent(new Event("dragend"));
  } finally {
    stop();
  }
  assert.equal(currentOutgoingDrag(Date.now() + 5_000), null);
});
