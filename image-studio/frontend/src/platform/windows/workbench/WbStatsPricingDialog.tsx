import { useMemo, useState } from "react";
import { Coins } from "lucide-react";
import {
  currencySymbol,
  parseLimitInput,
  parsePriceInput,
  PRICE_CURRENCIES,
  type PriceCurrency,
  type SpendLimits,
  type UpstreamPricing,
} from "../../../lib/upstreamPricing";
import { UPSTREAM_PRICE_TIERS, type UpstreamPriceTier } from "../../../lib/upstreamRuns";
import { WbDialog } from "./WbDialog";
import { Seg, cx } from "./wbPrimitives";
import "./wb-spend.css";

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

// 两个上限输入框里的文字。
type LimitTexts = Record<keyof SpendLimits, string>;

function initialLimitTexts(limits: SpendLimits): LimitTexts {
  return {
    perRun: limits.perRun !== undefined ? String(limits.perRun) : "",
    daily: limits.daily !== undefined ? String(limits.daily) : "",
  };
}

// 每个上游按档位填单价，底下再填两个可选的花费上限。渠道列表里的配置都列出来（还没用过的
// 也能先填），记录里有、但渠道已经删掉的上游排在后面。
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
  const [limitTexts, setLimitTexts] = useState<LimitTexts>(() => initialLimitTexts(pricing.limits));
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

  const badLimits = useMemo(() => {
    const bad = new Set<keyof SpendLimits>();
    if (parseLimitInput(limitTexts.perRun) === null) bad.add("perRun");
    if (parseLimitInput(limitTexts.daily) === null) bad.add("daily");
    return bad;
  }, [limitTexts]);

  const blocked = invalid.size > 0 || badLimits.size > 0;

  function save() {
    if (blocked) return;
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
    const limits: SpendLimits = {};
    const perRun = parseLimitInput(limitTexts.perRun);
    const daily = parseLimitInput(limitTexts.daily);
    if (typeof perRun === "number") limits.perRun = perRun;
    if (typeof daily === "number") limits.daily = daily;
    onSave({ currency, prices, limits });
  }

  return (
    <WbDialog
      open
      onClose={onClose}
      title="上游单价"
      subtitle="按每张图的价格填写，用来估算花费；失败的请求不计费。底下还能设花费上限。"
      icon={<Coins />}
      width={620}
      footer={(
        <>
          <button type="button" className="wb-btn-primary is-plain" disabled={blocked} onClick={save}>保存</button>
          <button type="button" className="wb-btn" onClick={onClose}>取消</button>
        </>
      )}
      footerStart={invalid.size > 0
        ? <span className="wb-st-bad-text">有 {invalid.size} 个价格填得不对，只能填数字，例如 0.02</span>
        : badLimits.size > 0
          ? <span className="wb-st-bad-text">上限只能填数字，例如 5；留空就是不限</span>
          : null}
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

        <div className="wb-sl">
          <span className="wb-lbl">花费上限（可选）</span>
          <div className="wb-sl-rows">
            <LimitField
              label="单次预计超过"
              suffix="时先确认"
              symbol={symbol}
              value={limitTexts.perRun}
              invalid={badLimits.has("perRun")}
              onChange={(value) => setLimitTexts((current) => ({ ...current, perRun: value }))}
              onEnter={save}
            />
            <LimitField
              label="当天累计超过"
              suffix="时提醒"
              symbol={symbol}
              value={limitTexts.daily}
              invalid={badLimits.has("daily")}
              onChange={(value) => setLimitTexts((current) => ({ ...current, daily: value }))}
              onEnter={save}
            />
          </div>
          <p className="wb-hint">
            超过上限时出图前会先问一句，确认了照常出。当天累计按今天成功出图的张数估算，失败的请求不算钱。
            留空就是不限。
          </p>
        </div>
      </div>
    </WbDialog>
  );
}

// 一条上限：「单次预计超过 ¥__ 时先确认」。
function LimitField({
  label,
  suffix,
  symbol,
  value,
  invalid,
  onChange,
  onEnter,
}: {
  label: string;
  suffix: string;
  symbol: string;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
  onEnter: () => void;
}) {
  return (
    <label className="wb-sl-row">
      <span className="wb-sl-t">{label}</span>
      <span className="wb-st-price">
        <span aria-hidden="true">{symbol}</span>
        <input
          className={cx("wb-input wb-num", invalid && "is-invalid")}
          inputMode="decimal"
          placeholder="不限"
          aria-label={`${label}多少${suffix}`}
          aria-invalid={invalid || undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") onEnter();
          }}
        />
      </span>
      <span className="wb-sl-t">{suffix}</span>
    </label>
  );
}
