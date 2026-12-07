// 每个上游按尺寸档位（1K / 2K / 4K）设的单价，用来估算花费。只是估算，按出图张数乘单价，
// 失败的请求不计费。存在 localStorage，桌面端随设置一起同步进本地数据库（settingsMirror）。
// 键是上游统计里的上游键：profile:<渠道 id>，没有渠道 id 的旧记录用 host:<地址>。

import { UPSTREAM_PRICE_TIERS, type UpstreamPriceTier } from "./upstreamRuns.ts";

export const UPSTREAM_PRICING_KEY = "gptcodex.upstreamPricing";

export type PriceCurrency = "CNY" | "USD";
export type UpstreamPriceTable = Partial<Record<UpstreamPriceTier, number>>;

// 两个可选的花费上限，货币跟单价一致。留空（undefined）= 不限。
export type SpendLimits = {
  // 单次预计花费超过它，出图前先确认一次。
  perRun?: number;
  // 今天已花 + 这次预计超过它，出图前先确认一次。
  daily?: number;
};

export type UpstreamPricing = {
  currency: PriceCurrency;
  prices: Record<string, UpstreamPriceTable>;
  limits: SpendLimits;
};

export const PRICE_CURRENCIES: ReadonlyArray<{ value: PriceCurrency; label: string; symbol: string }> = [
  { value: "CNY", label: "人民币", symbol: "¥" },
  { value: "USD", label: "美元", symbol: "$" },
];

const MAX_PRICE = 100_000;
// 上限是一天的总额，比单价大得多，所以单独放宽。
const MAX_LIMIT = 100_000_000;

export function emptyUpstreamPricing(): UpstreamPricing {
  return { currency: "CNY", prices: {}, limits: {} };
}

function cleanAmount(value: unknown, max: number): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(n) || n < 0 || n > max) return undefined;
  return Math.round(n * 1e6) / 1e6;
}

function cleanPrice(value: unknown): number | undefined {
  return cleanAmount(value, MAX_PRICE);
}

// 输入框里的文字：空 = 不设（undefined），填错 = null，否则是单价。
export function parsePriceInput(text: string): number | undefined | null {
  return parseAmountInput(text, MAX_PRICE);
}

// 上限输入框：和单价一样的规矩，只是允许更大的数；0 当成不设（0 元上限等于不让出图）。
export function parseLimitInput(text: string): number | undefined | null {
  const limit = parseAmountInput(text, MAX_LIMIT);
  return limit === 0 ? undefined : limit;
}

function parseAmountInput(text: string, max: number): number | undefined | null {
  const value = String(text ?? "").trim().replace(/^[¥$￥]\s*/, "");
  if (!value) return undefined;
  if (!/^\d+(?:\.\d*)?$|^\.\d+$/.test(value)) return null;
  const amount = cleanAmount(value, max);
  return amount === undefined ? null : amount;
}

export function normalizeSpendLimits(raw: unknown): SpendLimits {
  if (!raw || typeof raw !== "object") return {};
  const o = raw as Record<string, unknown>;
  const out: SpendLimits = {};
  const perRun = cleanAmount(o.perRun, MAX_LIMIT);
  const daily = cleanAmount(o.daily, MAX_LIMIT);
  // 0 不是上限，是「不限」。
  if (perRun) out.perRun = perRun;
  if (daily) out.daily = daily;
  return out;
}

export function hasSpendLimit(limits: SpendLimits): boolean {
  return limits.perRun !== undefined || limits.daily !== undefined;
}

export function normalizeUpstreamPricing(raw: unknown): UpstreamPricing {
  const out = emptyUpstreamPricing();
  if (!raw || typeof raw !== "object") return out;
  const o = raw as Record<string, unknown>;
  if (o.currency === "USD") out.currency = "USD";
  out.limits = normalizeSpendLimits(o.limits);
  const prices = o.prices && typeof o.prices === "object" ? (o.prices as Record<string, unknown>) : {};
  for (const key of Object.keys(prices)) {
    const table = prices[key];
    if (!key.trim() || !table || typeof table !== "object") continue;
    const clean: UpstreamPriceTable = {};
    for (const tier of UPSTREAM_PRICE_TIERS) {
      const price = cleanPrice((table as Record<string, unknown>)[tier]);
      if (price !== undefined) clean[tier] = price;
    }
    if (Object.keys(clean).length > 0) out.prices[key] = clean;
  }
  return out;
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadUpstreamPricing(storage: Storage | null = defaultStorage()): UpstreamPricing {
  if (!storage) return emptyUpstreamPricing();
  try {
    const text = storage.getItem(UPSTREAM_PRICING_KEY);
    return text ? normalizeUpstreamPricing(JSON.parse(text)) : emptyUpstreamPricing();
  } catch {
    return emptyUpstreamPricing();
  }
}

const pricingListeners = new Set<() => void>();

// 单价或上限被改过时通知。生成按钮旁的花费估算一直挂着，靠这个跟上最新的单价。
export function onUpstreamPricingChanged(listener: () => void): () => void {
  pricingListeners.add(listener);
  return () => {
    pricingListeners.delete(listener);
  };
}

export function saveUpstreamPricing(pricing: UpstreamPricing, storage: Storage | null = defaultStorage()): void {
  if (!storage) return;
  const clean = normalizeUpstreamPricing(pricing);
  if (Object.keys(clean.prices).length === 0 && clean.currency === "CNY" && !hasSpendLimit(clean.limits)) {
    storage.removeItem(UPSTREAM_PRICING_KEY);
  } else {
    storage.setItem(UPSTREAM_PRICING_KEY, JSON.stringify(clean));
  }
  for (const listener of Array.from(pricingListeners)) {
    try {
      listener();
    } catch (error) {
      if (typeof console !== "undefined") console.warn("单价监听失败", error);
    }
  }
}

export function priceOf(pricing: UpstreamPricing, key: string, tier: UpstreamPriceTier): number | undefined {
  return pricing.prices[key]?.[tier];
}

export function hasAnyPrice(pricing: UpstreamPricing): boolean {
  return Object.keys(pricing.prices).length > 0;
}

export function currencySymbol(currency: PriceCurrency): string {
  return currency === "USD" ? "$" : "¥";
}

// ¥0.02、¥0.035、¥12.40、¥1,284.50。不到 1 块的金额多留几位小数，单价才看得清。
export function formatMoney(amount: number, currency: PriceCurrency): string {
  const symbol = currencySymbol(currency);
  if (!Number.isFinite(amount) || amount === 0) return `${symbol}0`;
  const abs = Math.abs(amount);
  const digits = abs < 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 4 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return `${amount < 0 ? "-" : ""}${symbol}${abs.toLocaleString("en-US", digits)}`;
}
