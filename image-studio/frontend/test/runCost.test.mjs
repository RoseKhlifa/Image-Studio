import assert from "node:assert/strict";
import test from "node:test";

const cost = await import("../src/lib/runCost.ts");
const pricing = await import("../src/lib/upstreamPricing.ts");

// profile:a 便宜、profile:b 贵；b 只填了 1K，2K 没填。
function table(currency = "CNY") {
  return pricing.normalizeUpstreamPricing({
    currency,
    prices: {
      "profile:a": { "1K": 0.1, "2K": 0.3 },
      "profile:b": { "1K": 1 },
    },
  });
}

const openai = { apiMode: "images", requestPolicy: "openai", imageModelID: "gpt-image-1" };
// gpt-image-1 没有 2K 以上的尺寸，要验 2K / 4K 档位得用支持大图的模型。
const big = { apiMode: "images", requestPolicy: "openai", imageModelID: "gpt-image-2" };
const sizing = { mode: "generate", size: "1024x1024", editAutoAspectResolution: "", customAspectRatios: [] };
const sizing2K = { ...sizing, size: "2048x2048" };

test("单价按这次实际会请求的尺寸档位查", () => {
  assert.equal(cost.priceTierForRun(openai, sizing), "1K");
  assert.equal(cost.priceTierForRun(big, sizing2K), "2K");
  // auto 按 1K 计。
  assert.equal(cost.priceTierForRun(openai, { ...sizing, size: "auto" }), "1K");
  // 模型不支持这个尺寸时按它实际会请求的那个档位算：gpt-image-1 没有 2K，退回 1K。
  assert.equal(cost.priceTierForRun(openai, sizing2K), "1K");
  // 图生图跟随参考图比例时，档位就是选的那个分辨率，和 size 无关。
  assert.equal(
    cost.priceTierForRun(big, { ...sizing2K, mode: "edit", editAutoAspectResolution: "1k" }),
    "1K",
  );
});

test("估价 = 张数 × 单价，按渠道各算各的", () => {
  const one = cost.estimateRunCost(table(), [{ profileId: "a", capability: openai, images: 3 }], sizing);
  assert.deepEqual(one, { amount: 0.3, currency: "CNY", images: 3 });
  // 2K 档位用 2K 的单价。
  assert.equal(cost.estimateRunCost(table(), [{ profileId: "a", capability: big, images: 2 }], sizing2K).amount, 0.6);
  // 多个渠道（对比出图）加起来。
  const two = cost.estimateRunCost(table(), [
    { profileId: "a", capability: openai, images: 2 },
    { profileId: "b", capability: openai, images: 2 },
  ], sizing);
  assert.deepEqual(two, { amount: 2.2, currency: "CNY", images: 4 });
});

test("有渠道在这个档位没填单价就不估，返回 null", () => {
  // b 没填 2K。
  assert.equal(cost.estimateRunCost(table(), [{ profileId: "b", capability: big, images: 1 }], sizing2K), null);
  // 一个渠道算得出、另一个算不出：整次都不估，不然报出来的数字偏低。
  assert.equal(cost.estimateRunCost(table(), [
    { profileId: "a", capability: big, images: 1 },
    { profileId: "b", capability: big, images: 1 },
  ], sizing2K), null);
  // 没填过单价的渠道、没有渠道 id、一张都不出：都是 null。
  assert.equal(cost.estimateRunCost(table(), [{ profileId: "zzz", capability: openai, images: 1 }], sizing), null);
  assert.equal(cost.estimateRunCost(table(), [{ profileId: "", capability: openai, images: 1 }], sizing), null);
  assert.equal(cost.estimateRunCost(table(), [{ profileId: "a", capability: openai, images: 0 }], sizing), null);
  assert.equal(cost.estimateRunCost(table(), [], sizing), null);
});

test("估价带着单价表的货币，不同货币不混算", () => {
  const cny = cost.estimateRunCost(table("CNY"), [{ profileId: "a", capability: openai, images: 1 }], sizing);
  const usd = cost.estimateRunCost(table("USD"), [{ profileId: "a", capability: openai, images: 1 }], sizing);
  // 金额一样，货币跟着表走，不做任何换算。
  assert.equal(cny.amount, usd.amount);
  assert.equal(cny.currency, "CNY");
  assert.equal(usd.currency, "USD");
  assert.equal(cost.formatRunCostLabel(cny), "1 张 · 约 ¥0.10");
  assert.equal(cost.formatRunCostLabel(usd), "1 张 · 约 $0.10");
});

test("这次要发给哪些渠道、各发几张", () => {
  const profiles = [
    { id: "a", name: "甲", apiMode: "images", requestPolicy: "openai", imageModelID: "m1" },
    { id: "b", name: "乙", apiMode: "responses", requestPolicy: "openai", imageModelID: "m2" },
  ];
  // 普通出图：当前渠道一条，张数是调用方给的。
  assert.deepEqual(cost.runCostTargets({ profiles, activeProfileId: "a", images: 4 }), [
    { profileId: "a", capability: { apiMode: "images", requestPolicy: "openai", imageModelID: "m1" }, images: 4 },
  ]);
  // 对比出图：每个勾选的渠道各出 perProfile 张。
  assert.deepEqual(
    cost.runCostTargets({ profiles, activeProfileId: "a", compareProfiles: profiles, comparePerProfile: 2, images: 9 })
      .map((target) => [target.profileId, target.images]),
    [["a", 2], ["b", 2]],
  );
  // 换渠道重试：只发给指定的那个渠道。
  assert.deepEqual(
    cost.runCostTargets({ profiles, activeProfileId: "a", images: 2, profileOverride: profiles[1] })
      .map((target) => [target.profileId, target.capability.apiMode, target.images]),
    [["b", "responses", 2]],
  );
  // 当前渠道已经被删掉：估不出来。
  assert.deepEqual(cost.runCostTargets({ profiles, activeProfileId: "gone", images: 1 }), []);
});

test("今天已花只算今天成功出图的那些", () => {
  const now = new Date(2026, 11, 7, 14, 30).getTime();
  const today = cost.startOfDay(now);
  const runs = [
    { outcome: "success", at: today + 1000, profileId: "a", host: "a.invalid", tier: "1K" },
    { outcome: "success", at: today + 2000, profileId: "a", host: "a.invalid", tier: "2K" },
    // 失败和取消不算钱。
    { outcome: "failure", at: today + 3000, profileId: "a", host: "a.invalid", tier: "2K" },
    { outcome: "cancelled", at: today + 4000, profileId: "a", host: "a.invalid", tier: "2K" },
    // 昨天的不算。
    { outcome: "success", at: today - 1000, profileId: "a", host: "a.invalid", tier: "1K" },
    // 这个渠道这个档位没填单价：算不出来，不计入。
    { outcome: "success", at: today + 5000, profileId: "b", host: "b.invalid", tier: "2K" },
  ];
  assert.equal(cost.spentSince(runs, table(), today), 0.4);
  // 跨天：第二天零点起，昨天那些都不算了。
  const tomorrow = cost.startOfDay(now + 24 * 60 * 60 * 1000);
  assert.equal(cost.spentSince(runs, table(), tomorrow), 0);
  assert.equal(tomorrow - today, 24 * 60 * 60 * 1000);
});

test("单次上限：超过才问，正好等于不问", () => {
  const estimate = { amount: 5, currency: "CNY", images: 5 };
  assert.equal(cost.checkSpendLimits({ estimate, limits: {}, spentToday: 0 }), null);
  assert.equal(cost.checkSpendLimits({ estimate, limits: { perRun: 5 }, spentToday: 0 }), null);
  const hit = cost.checkSpendLimits({ estimate, limits: { perRun: 3 }, spentToday: 0 });
  assert.equal(hit.kind, "perRun");
  assert.equal(hit.title, "这次花费超过上限");
  assert.equal(hit.message, "这次预计约 ¥5.00，超过你设的单次上限 ¥3.00。继续？");
});

test("当天上限：今天已花加上这次才算", () => {
  const estimate = { amount: 2, currency: "CNY", images: 2 };
  // 单独这次不超，加上今天已花就超了。
  assert.equal(cost.checkSpendLimits({ estimate, limits: { daily: 10 }, spentToday: 7 }), null);
  const hit = cost.checkSpendLimits({ estimate, limits: { daily: 10 }, spentToday: 9 });
  assert.equal(hit.kind, "daily");
  assert.equal(hit.message, "今天已花约 ¥9.00，这次预计约 ¥2.00，加起来超过你设的当天上限 ¥10.00。继续？");
  // 两个上限都超：先说单次那个。
  assert.equal(cost.checkSpendLimits({ estimate, limits: { perRun: 1, daily: 10 }, spentToday: 9 }).kind, "perRun");
});

test("上限提示用单价表的货币", () => {
  const hit = cost.checkSpendLimits({
    estimate: { amount: 5, currency: "USD", images: 1 },
    limits: { perRun: 3 },
    spentToday: 0,
  });
  assert.match(hit.message, /\$5\.00/);
  assert.match(hit.message, /\$3\.00/);
  assert.doesNotMatch(hit.message, /¥/);
});
