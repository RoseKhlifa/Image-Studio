import { useMemo, useState } from "react";
import { Coins } from "lucide-react";
import {
  currencySymbol,
  parsePriceInput,
  PRICE_CURRENCIES,
  type PriceCurrency,
  type UpstreamPricing,
} from "../../../lib/upstreamPricing";
import { UPSTREAM_PRICE_TIERS, type UpstreamPriceTier } from "../../../lib/upstreamRuns";
import { WbDialog } from "./WbDialog";
import { Seg, cx } from "./wbPrimitives";

export type PricingRow = {
  key: string;
  name: string;
  sub: string;
  removed?: boolean;
};

type Texts = Record<string, Record<UpstreamPriceTier, string>>;

function initialTexts(rows: PricingRow[], pricing: UpstreamPricing): Texts {
  const out: Texts = {};
  for (const row of rows) {
    const table = pricing.prices[row.key] ?? {};
    out[row.key] = {
      "1K": table["1K"] !== undefined ? String(table["1K"]) : "",
      "2K": table["2K"] !== undefined ? String(table["2K"]) : "",
      "4K": table["4K"] !== undefined ? String(table["4K"]) : "",
    };
  }
  return out;
}

// 每个上游按档位填单价。渠道列表里的配置都列出来（还没用过的也能先填），记录里有、
// 但渠道已经删掉的上游排在后面。
export function WbStatsPricingDialog({
  rows,
  pricing,
  onSave,
  onClose,
}: {
  rows: PricingRow[];
  pricing: UpstreamPricing;
  onSave: (next: UpstreamPricing) => void;
  onClose: () => void;
}) {
  const [currency, setCurrency] = useState<PriceCurrency>(pricing.currency);
  const [texts, setTexts] = useState<Texts>(() => initialTexts(rows, pricing));
  const symbol = currencySymbol(currency);

  const invalid = useMemo(() => {
    const bad = new Set<string>();
    for (const row of rows) {
      for (const tier of UPSTREAM_PRICE_TIERS) {
        if (parsePriceInput(texts[row.key]?.[tier] ?? "") === null) bad.add(`${row.key}|${tier}`);
      }
    }
    return bad;
  }, [rows, texts]);

  function save() {
    if (invalid.size > 0) return;
    // 不在这张表里的上游（这次没列出来）保留原来的单价。
    const prices: UpstreamPricing["prices"] = { ...pricing.prices };
    for (const row of rows) {
      const table: Partial<Record<UpstreamPriceTier, number>> = {};
      for (const tier of UPSTREAM_PRICE_TIERS) {
        const price = parsePriceInput(texts[row.key]?.[tier] ?? "");
        if (typeof price === "number") table[tier] = price;
      }
      if (Object.keys(table).length > 0) prices[row.key] = table;
      else delete prices[row.key];
    }
    onSave({ currency, prices });
  }

  return (
    <WbDialog
      open
      onClose={onClose}
      title="上游单价"
      subtitle="按每张图的价格填写，用来估算花费；失败的请求不计费。"
      icon={<Coins />}
      width={620}
      footer={(
        <>
          <button type="button" className="wb-btn-primary is-plain" disabled={invalid.size > 0} onClick={save}>保存</button>
          <button type="button" className="wb-btn" onClick={onClose}>取消</button>
        </>
      )}
      footerStart={invalid.size > 0 ? <span className="wb-st-bad-text">有 {invalid.size} 个价格填得不对，只能填数字，例如 0.02</span> : null}
    >
      <div className="wb-st-pricing">
        <div className="wb-st-price-cur">
          <span className="wb-lbl">币种</span>
          <Seg
            size="sm"
            value={currency}
            options={PRICE_CURRENCIES.map((item) => ({ value: item.value, label: `${item.symbol} ${item.label}` }))}
            onChange={setCurrency}
            ariaLabel="币种"
          />
        </div>
        {rows.length === 0 ? (
          <p className="wb-st-table-empty">还没有上游配置。先在设置里新建一条，再回来填单价。</p>
        ) : (
          <table className="wb-st-price-table">
            <colgroup>
              <col />
              <col className="c-price" />
              <col className="c-price" />
              <col className="c-price" />
            </colgroup>
            <thead>
              <tr>
                <th>上游</th>
                {UPSTREAM_PRICE_TIERS.map((tier) => <th key={tier}>{tier} 每张</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.key}>
                  <td>
                    <span className="wb-st-name">
                      <span className="wb-st-name-line">
                        <strong className="wb-st-ellipsis">{row.name}</strong>
                        {row.removed ? <span className="wb-st-mini">已删除</span> : null}
                      </span>
                      {row.sub ? <span className="wb-st-sub wb-st-ellipsis">{row.sub}</span> : null}
                    </span>
                  </td>
                  {UPSTREAM_PRICE_TIERS.map((tier) => {
                    const id = `${row.key}|${tier}`;
                    return (
                      <td key={tier}>
                        <label className="wb-st-price">
                          <span aria-hidden="true">{symbol}</span>
                          <input
                            className={cx("wb-input wb-num", invalid.has(id) && "is-invalid")}
                            inputMode="decimal"
                            placeholder="—"
                            aria-label={`${row.name} ${tier} 每张价格`}
                            aria-invalid={invalid.has(id) || undefined}
                            data-autofocus={index === 0 && tier === "1K" ? true : undefined}
                            value={texts[row.key]?.[tier] ?? ""}
                            onChange={(event) => {
                              const value = event.target.value;
                              setTexts((current) => ({ ...current, [row.key]: { ...current[row.key], [tier]: value } }));
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") save();
                            }}
                          />
                        </label>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="wb-hint">档位按请求的尺寸算：长边约 1024、2048、4096 像素分别是 1K、2K、4K，auto 按 1K 计。没填的档位不计入花费。</p>
      </div>
    </WbDialog>
  );
}
