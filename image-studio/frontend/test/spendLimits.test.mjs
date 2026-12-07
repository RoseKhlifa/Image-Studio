import assert from "node:assert/strict";
import test from "node:test";

const pricing = await import("../src/lib/upstreamPricing.ts");

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

test("上限输入框：空是不限，0 也是不限，填错是 null", () => {
  assert.equal(pricing.parseLimitInput(""), undefined);
  assert.equal(pricing.parseLimitInput("  "), undefined);
  assert.equal(pricing.parseLimitInput("0"), undefined);
  assert.equal(pricing.parseLimitInput("5"), 5);
  assert.equal(pricing.parseLimitInput("12.50"), 12.5);
  // 带货币符号的照样认。
  assert.equal(pricing.parseLimitInput("¥8"), 8);
  assert.equal(pricing.parseLimitInput("$8"), 8);
  assert.equal(pricing.parseLimitInput("abc"), null);
  assert.equal(pricing.parseLimitInput("-3"), null);
  // 上限允许比单价大得多（一天的总额）。
  assert.equal(pricing.parseLimitInput("500000"), 500000);
});

test("上限的清洗：只收数字，0 和负数当不限", () => {
  assert.deepEqual(pricing.normalizeSpendLimits({ perRun: 5, daily: 20 }), { perRun: 5, daily: 20 });
  assert.deepEqual(pricing.normalizeSpendLimits({ perRun: 0, daily: -1 }), {});
  assert.deepEqual(pricing.normalizeSpendLimits({ perRun: "5" }), { perRun: 5 });
  assert.deepEqual(pricing.normalizeSpendLimits({ perRun: "abc" }), {});
  assert.deepEqual(pricing.normalizeSpendLimits(null), {});
  assert.equal(pricing.hasSpendLimit({}), false);
  assert.equal(pricing.hasSpendLimit({ perRun: 1 }), true);
  assert.equal(pricing.hasSpendLimit({ daily: 1 }), true);
});

test("上限随单价一起存一起读", () => {
  const storage = fakeStorage();
  pricing.saveUpstreamPricing(
    { currency: "USD", prices: { "profile:a": { "1K": 0.2 } }, limits: { perRun: 3, daily: 25 } },
    storage,
  );
  const read = pricing.loadUpstreamPricing(storage);
  assert.equal(read.currency, "USD");
  assert.deepEqual(read.prices, { "profile:a": { "1K": 0.2 } });
  assert.deepEqual(read.limits, { perRun: 3, daily: 25 });
  // 存的就是一个键，和单价同步那套不变。
  assert.deepEqual([...storage.map.keys()], [pricing.UPSTREAM_PRICING_KEY]);
});

test("只设了上限、没填单价时也要存下来", () => {
  const storage = fakeStorage();
  pricing.saveUpstreamPricing({ currency: "CNY", prices: {}, limits: { daily: 10 } }, storage);
  assert.deepEqual(pricing.loadUpstreamPricing(storage).limits, { daily: 10 });
  // 单价和上限都空：这个键删掉。
  pricing.saveUpstreamPricing({ currency: "CNY", prices: {}, limits: {} }, storage);
  assert.equal(storage.getItem(pricing.UPSTREAM_PRICING_KEY), null);
});

test("旧数据没有 limits 字段，照常读成不限", () => {
  const storage = fakeStorage({
    [pricing.UPSTREAM_PRICING_KEY]: JSON.stringify({ currency: "CNY", prices: { "profile:a": { "1K": 0.1 } } }),
  });
  const read = pricing.loadUpstreamPricing(storage);
  assert.deepEqual(read.limits, {});
  assert.equal(pricing.hasSpendLimit(read.limits), false);
  assert.deepEqual(read.prices, { "profile:a": { "1K": 0.1 } });
  // 空的单价表也有 limits，别的代码可以直接读。
  assert.deepEqual(pricing.emptyUpstreamPricing().limits, {});
});

test("改过单价会通知在听的人", () => {
  const storage = fakeStorage();
  let hits = 0;
  const off = pricing.onUpstreamPricingChanged(() => { hits += 1; });
  pricing.saveUpstreamPricing({ currency: "CNY", prices: {}, limits: { perRun: 1 } }, storage);
  assert.equal(hits, 1);
  off();
  pricing.saveUpstreamPricing({ currency: "CNY", prices: {}, limits: { perRun: 2 } }, storage);
  assert.equal(hits, 1);
});
