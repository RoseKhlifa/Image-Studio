// 每个上游按尺寸档位（1K / 2K / 4K）设的单价，用来估算花费。只是估算，按出图张数乘单价，
// 失败的请求不计费。存在 localStorage，桌面端随设置一起同步进本地数据库（settingsMirror）。
// 键是上游统计里的上游键：profile:<渠道 id>，没有渠道 id 的旧记录用 host:<地址>。

import { UPSTREAM_PRICE_TIERS, type UpstreamPriceTier } from "./upstreamRuns.ts";

export const UPSTREAM_PRICING_KEY = "gptcodex.upstreamPricing";

export type PriceCurrency = "CNY" | "USD";
export type UpstreamPriceTable = Partial<Record<UpstreamPriceTier, number>>;
export type UpstreamPricing = {
  currency: PriceCurrency;
  prices: Record<string, UpstreamPriceTable>;
};

export const PRICE_CURRENCIES: ReadonlyArray<{ value: PriceCurrency; label: string; symbol: string }> = [
  { value: "CNY", label: "人民币", symbol: "¥" },
  { value: "USD", label: "美元", symbol: "$" },
];

const MAX_PRICE = 100_000;

export function emptyUpstreamPricing(): UpstreamPricing {
  return { currency: "CNY", prices: {} };
}

function cleanPrice(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(n) || n < 0 || n > MAX_PRICE) return undefined;
  return Math.round(n * 1e6) / 1e6;
}

// 输入框里的文字：空 = 不设（undefined），填错 = null，否则是单价。
export function parsePriceInput(text: string): number | undefined | null {
  const value = String(text ?? "").trim().replace(/^[¥$￥]\s*/, "");
  if (!value) return undefined;
  if (!/^\d+(?:\.\d*)?$|^\.\d+$/.test(value)) return null;
  const price = cleanPrice(value);
  return price === undefined ? null : price;
}

export function normalizeUpstreamPricing(raw: unknown): UpstreamPricing {
  const out = emptyUpstreamPricing();
  if (!raw || typeof raw !== "object") return out;
  const o = raw as Record<string, unknown>;
  if (o.currency === "USD") out.currency = "USD";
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

export function saveUpstreamPricing(pricing: UpstreamPricing, storage: Storage | null = defaultStorage()): void {
  if (!storage) return;
  const clean = normalizeUpstreamPricing(pricing);
  if (Object.keys(clean.prices).length === 0 && clean.currency === "CNY") {
    storage.removeItem(UPSTREAM_PRICING_KEY);
    return;
  }
  storage.setItem(UPSTREAM_PRICING_KEY, JSON.stringify(clean));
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
