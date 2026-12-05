import { useLayoutEffect, useRef, useState } from "react";
import type React from "react";
import { Coins } from "lucide-react";
import { formatMoney, type PriceCurrency } from "../../../lib/upstreamPricing";
import { formatCount, formatDurationMs, formatRate, type StatsPoint, type StatsWindow } from "../../../lib/upstreamStats";
import { cx } from "./wbPrimitives";

// 上游统计的主图：请求数（成功 / 失败 / 取消叠在一根柱子上）、成功率、耗时（中位和 P90 两条线）、
// 花费。颜色走主题变量（wb-stats.css 的 --st-*），柱子不超过 24px 宽、顶端 4px 圆角，
// 叠起来的各段之间留 2px 底色缝；线 2px，端点带 2px 底色描边。悬停或用方向键看每一格的数值，
// 屏幕阅读器读隐藏的表格。

export type ChartMetric = "requests" | "rate" | "latency" | "cost";

const PLOT_H = 172;
const TOP_PAD = 12;
const AXIS_H = 24;
const GUTTER = 46;
const RIGHT_PAD = 12;
const GAP = 2;
const BAR_MAX = 24;

type Props = {
  window: StatsWindow;
  points: StatsPoint[];
  metric: ChartMetric;
  currency: PriceCurrency;
  // 还没设任何单价：花费图换成提示。
  unpriced: boolean;
  onSetPrices: () => void;
  // 正在刷新：保持上一帧，调暗一点。
  dim?: boolean;
};

type Scale = { min: number; max: number; ticks: number[] };

function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const base = 10 ** Math.floor(Math.log10(raw));
  const f = raw / base;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * base;
}

function scaleFor(min: number, max: number, integer: boolean): Scale {
  let top = max;
  if (!(top > min)) top = min + (integer ? 4 : 1);
  let step = niceStep((top - min) / 4);
  if (integer) step = Math.max(1, Math.round(step));
  const end = Math.ceil((top - min) / step - 1e-9) * step + min;
  const ticks: number[] = [];
  for (let value = min; value <= end + step / 1000; value += step) ticks.push(Math.round(value * 1e6) / 1e6);
  return { min, max: end, ticks };
}

function compactCount(n: number): string {
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  return formatCount(n);
}

// 耗时刻度落在顺眼的时长上。步长不到一分钟就全写秒（0s 20s 40s 60s），
// 整分钟就全写分（0m 1m 2m），一根轴上不混着写。
const TIME_STEPS_S = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1800, 3600];

function timeScale(maxMs: number): { scale: Scale; format: (ms: number) => string } {
  const top = maxMs > 0 ? maxMs : 60_000;
  const stepS = TIME_STEPS_S.find((s) => s * 4 >= top / 1000) ?? Math.ceil(top / 1000 / 4 / 3600) * 3600;
  const step = stepS * 1000;
  const ticks: number[] = [];
  for (let value = 0; value <= Math.ceil(top / step) * step; value += step) ticks.push(value);
  const format = stepS >= 60
    ? (ms: number) => `${Math.round(ms / 60_000)}m`
    : (ms: number) => `${Math.round(ms / 1000)}s`;
  return { scale: { min: 0, max: ticks[ticks.length - 1], ticks }, format };
}

// 顶端圆角、底端方角的矩形（柱子长在基线上）。
function topRoundedRect(x: number, y: number, w: number, h: number, r: number): string {
  const radius = Math.max(0, Math.min(r, w / 2, h));
  return `M${x},${y + h}V${y + radius}Q${x},${y} ${x + radius},${y}H${x + w - radius}Q${x + w},${y} ${x + w},${y + radius}V${y + h}Z`;
}

type LineSeries = { key: string; label: string; className: string; values: Array<number | null> };

export function WbStatsChart({ window, points, metric, currency, unpriced, onSetPrices, dim }: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = wrapRef.current;
    if (!element) return undefined;
    const measure = () => setWidth(Math.max(280, Math.floor(element.clientWidth)));
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const n = points.length;
  const plotW = Math.max(40, width - GUTTER - RIGHT_PAD);
  const slot = plotW / Math.max(1, n);
  const cxOf = (i: number) => GUTTER + slot * (i + 0.5);
  const base = TOP_PAD + PLOT_H;
  const height = TOP_PAD + PLOT_H + AXIS_H;
  const unit = window.unit === "hour" ? "按小时" : "按天";

  let scale: Scale;
  let formatTick: (value: number) => string;
  let lines: LineSeries[] = [];
  let legend: Array<{ label: string; className: string; shape: "bar" | "line" }> = [];
  let title: string;
  if (metric === "requests") {
    const max = Math.max(0, ...points.map((p) => p.success + p.failure + p.cancelled));
    scale = scaleFor(0, max, true);
    formatTick = compactCount;
    title = `请求数 · ${unit}`;
    legend = [
      { label: "成功", className: "is-ok", shape: "bar" },
      { label: "失败", className: "is-bad", shape: "bar" },
      ...(points.some((p) => p.cancelled > 0) ? [{ label: "取消", className: "is-muted", shape: "bar" as const }] : []),
    ];
  } else if (metric === "rate") {
    const rates = points.map((p) => (p.successRate === null ? null : p.successRate * 100));
    const known = rates.filter((value): value is number => value !== null);
    const low = known.length > 0 ? Math.min(...known) : 100;
    const floor = Math.max(0, Math.min(90, Math.floor((low - 5) / 10) * 10));
    scale = { min: floor, max: 100, ticks: scaleFor(floor, 100, false).ticks.filter((t) => t <= 100) };
    formatTick = (value) => `${Math.round(value)}%`;
    title = `成功率 · ${unit}`;
    lines = [{ key: "rate", label: "成功率", className: "is-ok", values: rates }];
  } else if (metric === "latency") {
    const max = Math.max(0, ...points.map((p) => p.p90 ?? p.p50 ?? 0));
    const time = timeScale(max);
    scale = time.scale;
    formatTick = time.format;
    title = `成功请求耗时 · ${unit}`;
    lines = [
      { key: "p50", label: "中位", className: "is-ok", values: points.map((p) => p.p50) },
      { key: "p90", label: "P90", className: "is-ref", values: points.map((p) => p.p90) },
    ];
    legend = [
      { label: "中位", className: "is-ok", shape: "line" },
      { label: "P90", className: "is-ref", shape: "line" },
    ];
  } else {
    const max = Math.max(0, ...points.map((p) => p.cost));
    scale = scaleFor(0, max, false);
    formatTick = (value) => formatMoney(value, currency).replace(/\.00$/, "");
    title = `估算花费 · ${unit}`;
  }

  const y = (value: number) => base - ((value - scale.min) / (scale.max - scale.min || 1)) * PLOT_H;
  const barW = Math.max(2, Math.min(BAR_MAX, slot * 0.62));
  const radius = Math.min(4, barW / 2);

  const bars: React.ReactNode[] = [];
  if (metric === "requests" || metric === "cost") {
    points.forEach((point, i) => {
      const segments = metric === "requests"
        ? [
            { value: point.success, className: "is-ok" },
            { value: point.failure, className: "is-bad" },
            { value: point.cancelled, className: "is-muted" },
          ]
        : [{ value: point.cost, className: "is-ok" }];
      const drawn = segments.filter((segment) => segment.value > 0);
      let bottom = base;
      drawn.forEach((segment, k) => {
        const h = Math.max(2, (segment.value / (scale.max || 1)) * PLOT_H);
        const top = bottom - h;
        // 上面一段让出 2px 缝，柱子总高不变。
        const segBottom = k === 0 ? bottom : bottom - GAP;
        const segH = Math.max(1, segBottom - top);
        const x = cxOf(i) - barW / 2;
        bars.push(
          k === drawn.length - 1
            ? <path key={`${i}-${k}`} className={cx("wb-st-mark", segment.className)} d={topRoundedRect(x, top, barW, segH, radius)} />
            : <rect key={`${i}-${k}`} className={cx("wb-st-mark", segment.className)} x={x} y={top} width={barW} height={segH} />,
        );
        bottom = top;
      });
    });
  }

  const linePaths = lines.map((series) => {
    let d = "";
    let open = false;
    const dots: Array<{ i: number; v: number }> = [];
    series.values.forEach((value, i) => {
      if (value === null) {
        open = false;
        return;
      }
      d += `${open ? "L" : "M"}${cxOf(i).toFixed(1)},${y(value).toFixed(1)}`;
      const prev = i > 0 ? series.values[i - 1] : null;
      const next = i < n - 1 ? series.values[i + 1] : null;
      if (prev === null && next === null) dots.push({ i, v: value });
      open = true;
    });
    let last = -1;
    for (let i = n - 1; i >= 0; i--) {
      if (series.values[i] !== null) {
        last = i;
        break;
      }
    }
    if (last >= 0 && !dots.some((dot) => dot.i === last)) dots.push({ i: last, v: series.values[last] as number });
    return { series, d, dots };
  });

  const activePoint = active !== null ? points[active] : null;
  const activeBucket = active !== null ? window.buckets[active] : null;
  const hasData = points.some((p) => p.success + p.failure + p.cancelled > 0);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const delta = event.key === "ArrowRight" ? 1 : -1;
      setActive((current) => {
        const start = current ?? (delta > 0 ? -1 : n);
        return Math.max(0, Math.min(n - 1, start + delta));
      });
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : n - 1);
    } else if (event.key === "Escape" && active !== null) {
      event.preventDefault();
      event.stopPropagation();
      setActive(null);
    }
  };

  const showCostHint = metric === "cost" && unpriced;

  return (
    <figure className={cx("wb-st-chart", dim && "is-dim")} aria-label={title}>
      <figcaption className="wb-st-chart-head">
        <span className="wb-st-chart-title">{title}</span>
        {legend.length > 1 ? (
          <span className="wb-st-legend" aria-hidden="true">
            {legend.map((item) => (
              <span key={item.label} className="wb-st-legend-item">
                <i className={cx("wb-st-key", item.shape === "line" ? "is-line" : "is-bar", item.className)} />
                {item.label}
              </span>
            ))}
          </span>
        ) : null}
      </figcaption>
      <div
        ref={wrapRef}
        className="wb-st-plot"
        tabIndex={0}
        role="img"
        aria-label={`${title}。用左右方向键查看每一${window.unit === "hour" ? "小时" : "天"}的数值。`}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
      >
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          {activeBucket && !showCostHint ? (
            <rect className="wb-st-band" x={GUTTER + slot * (active as number)} y={TOP_PAD - 4} width={slot} height={PLOT_H + 4} rx={4} />
          ) : null}
          {scale.ticks.map((tick) => {
            // 1px 线落在半像素上才不发虚。
            const lineY = Math.round(y(tick)) + 0.5;
            return (
              <g key={tick}>
                <line className={tick === scale.min ? "wb-st-base" : "wb-st-grid"} x1={GUTTER} x2={width - RIGHT_PAD} y1={lineY} y2={lineY} />
                <text className="wb-st-ytick" x={GUTTER - 8} y={y(tick)} dy="0.35em" textAnchor="end">{formatTick(tick)}</text>
              </g>
            );
          })}
          {window.buckets.map((bucket, i) => (bucket.tick ? (
            <text
              key={bucket.start}
              className="wb-st-xtick"
              x={i === n - 1 && slot < 32 ? cxOf(i) + slot / 2 : cxOf(i)}
              y={base + 16}
              textAnchor={i === n - 1 && slot < 32 ? "end" : "middle"}
            >
              {bucket.tick}
            </text>
          ) : null))}
          {showCostHint ? null : bars}
          {linePaths.map(({ series, d }) => (d ? <path key={series.key} className={cx("wb-st-line", series.className)} d={d} /> : null))}
          {activeBucket && lines.length > 0 ? (
            <line className="wb-st-cross" x1={cxOf(active as number)} x2={cxOf(active as number)} y1={TOP_PAD} y2={base} />
          ) : null}
          {linePaths.map(({ series, dots }) => dots.map((dot) => (
            <circle key={`${series.key}-${dot.i}`} className={cx("wb-st-dot", series.className)} cx={cxOf(dot.i)} cy={y(dot.v)} r={4} />
          )))}
          {active !== null ? lines.map((series) => {
            const value = series.values[active];
            return value === null ? null : (
              <circle key={`hover-${series.key}`} className={cx("wb-st-dot", series.className)} cx={cxOf(active)} cy={y(value)} r={4.5} />
            );
          }) : null}
          {!showCostHint ? points.map((_, i) => (
            <rect
              key={`hit-${i}`}
              className="wb-st-hit"
              x={GUTTER + slot * i}
              y={0}
              width={slot}
              height={base}
              onPointerEnter={() => setActive(i)}
              onPointerMove={() => setActive(i)}
            />
          )) : null}
        </svg>
        {showCostHint ? (
          <div className="wb-st-chart-note" style={{ left: GUTTER, right: RIGHT_PAD, top: TOP_PAD, height: PLOT_H }}>
            <div className="wb-st-note-pill">
              <Coins className="wb-sm" aria-hidden="true" />
              <span>还没有设置单价，估算不了花费</span>
              <button type="button" className="wb-btn is-sm" onClick={onSetPrices}>设置单价</button>
            </div>
          </div>
        ) : !hasData ? (
          <div className="wb-st-chart-note is-quiet" style={{ left: GUTTER, right: RIGHT_PAD, top: TOP_PAD, height: PLOT_H }}>
            <span>这段时间没有请求</span>
          </div>
        ) : null}
        {activePoint && activeBucket && !showCostHint ? (
          <ChartTooltip
            point={activePoint}
            label={activeBucket.label}
            metric={metric}
            currency={currency}
            left={cxOf(active as number) < width / 2}
            x={cxOf(active as number)}
            width={width}
            slot={slot}
          />
        ) : null}
      </div>
      <table className="wb-st-sr">
        <caption>{title}</caption>
        <thead>
          <tr><th>时间</th><th>成功</th><th>失败</th><th>取消</th><th>成功率</th><th>中位耗时</th><th>P90 耗时</th><th>花费</th></tr>
        </thead>
        <tbody>
          {points.map((point, i) => (
            <tr key={window.buckets[i].start}>
              <th>{window.buckets[i].label}</th>
              <td>{point.success}</td>
              <td>{point.failure}</td>
              <td>{point.cancelled}</td>
              <td>{formatRate(point.successRate)}</td>
              <td>{formatDurationMs(point.p50)}</td>
              <td>{formatDurationMs(point.p90)}</td>
              <td>{formatMoney(point.cost, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function ChartTooltip({ point, label, metric, currency, left, x, width, slot }: {
  point: StatsPoint;
  label: string;
  metric: ChartMetric;
  currency: PriceCurrency;
  left: boolean;
  x: number;
  width: number;
  slot: number;
}) {
  const finished = point.success + point.failure;
  const rows: Array<{ value: string; label: string; className?: string }> = [];
  let foot = "";
  if (metric === "requests") {
    rows.push({ value: formatCount(point.success), label: "成功", className: "is-ok" });
    rows.push({ value: formatCount(point.failure), label: "失败", className: "is-bad" });
    if (point.cancelled > 0) rows.push({ value: formatCount(point.cancelled), label: "取消", className: "is-muted" });
    if (finished > 0) foot = `成功率 ${formatRate(point.successRate)}`;
  } else if (metric === "rate") {
    rows.push({ value: formatRate(point.successRate), label: "成功率", className: "is-ok" });
    // 和顶上「成功率」卡片一样写：取消的不算在分母里。
    foot = finished > 0
      ? `成功 ${formatCount(point.success)} / ${formatCount(finished)}`
      : point.cancelled > 0 ? "只有取消的请求" : "没有请求";
  } else if (metric === "latency") {
    rows.push({ value: formatDurationMs(point.p50), label: "中位", className: "is-ok" });
    rows.push({ value: formatDurationMs(point.p90), label: "P90", className: "is-ref" });
    foot = point.success > 0 ? `${formatCount(point.success)} 个成功请求` : "没有成功的请求";
  } else {
    rows.push({ value: formatMoney(point.cost, currency), label: "花费", className: "is-ok" });
    foot = `出图 ${formatCount(point.success)} 张`;
  }
  const style: React.CSSProperties = left
    ? { left: Math.min(x + slot / 2 + 8, width - 8) }
    : { right: Math.max(8, width - (x - slot / 2 - 8)) };
  return (
    <div className="wb-st-tip" style={style} role="status">
      <div className="wb-st-tip-title">{label}</div>
      {rows.map((row) => (
        <div key={row.label} className="wb-st-tip-row">
          <i className={cx("wb-st-key is-line", row.className)} />
          <strong className="wb-num">{row.value}</strong>
          <span>{row.label}</span>
        </div>
      ))}
      {foot ? <div className="wb-st-tip-foot">{foot}</div> : null}
    </div>
  );
}
