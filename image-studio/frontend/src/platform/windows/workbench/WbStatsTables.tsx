import { Fragment, useState } from "react";
import { ChevronRight, Copy } from "lucide-react";
import { describeUpstreamError } from "../../../lib/upstreamErrors";
import { formatMoney, type UpstreamPricing } from "../../../lib/upstreamPricing";
import { upstreamKey, type UpstreamRun } from "../../../lib/upstreamRuns";
import {
  failureKindTitle,
  formatCount,
  formatDurationMs,
  formatRate,
  runCost,
  type FailureKindGroup,
  type ModelStatsGroup,
  type StatsSummary,
  type StatsTag,
  type UpstreamStatsGroup,
} from "../../../lib/upstreamStats";
import { cx } from "./wbPrimitives";

const PAGE = 50;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatRunTime(at: number, now: number): string {
  const d = new Date(at);
  const today = new Date(now);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  if (d.toDateString() === today.toDateString()) return time;
  if (d.getFullYear() === today.getFullYear()) return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${time.slice(0, 5)}`;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

// 「最近一次」只要看个大概：今天 / 昨天 / 几月几号，到分钟。
export function formatLastSeen(at: number, now: number): string {
  const d = new Date(at);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfYesterday = new Date(startOfToday);
  startOfYesterday.setDate(startOfYesterday.getDate() - 1);
  if (at >= startOfToday.getTime()) return `今天 ${time}`;
  if (at >= startOfYesterday.getTime()) return `昨天 ${time}`;
  if (d.getFullYear() === startOfToday.getFullYear()) return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${time}`;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function rateTone(rate: number | null): string {
  if (rate === null) return "is-none";
  return rate >= 0.9 ? "is-ok" : rate >= 0.7 ? "is-warn" : "is-bad";
}

export function RateMeter({ rate }: { rate: number | null }) {
  return (
    <span className="wb-st-rate">
      <span className={cx("wb-st-meter", rateTone(rate))} aria-hidden="true">
        <span style={{ width: `${Math.round((rate ?? 0) * 1000) / 10}%` }} />
      </span>
      <span className="wb-num">{formatRate(rate)}</span>
    </span>
  );
}

// 中位到 P90 画成一段，圆点是中位；各行共用一把尺子，长短能直接比。
function DurationRange({ summary, max }: { summary: StatsSummary; max: number }) {
  if (summary.p50 === null) return <span className="wb-st-dim">—</span>;
  const p50 = summary.p50;
  const p90 = summary.p90 ?? p50;
  const at = (value: number) => `${Math.min(100, (value / (max || 1)) * 100)}%`;
  return (
    <span className="wb-st-dur">
      <span className="wb-st-range" aria-hidden="true">
        <span className="wb-st-range-fill" style={{ left: at(p50), width: `calc(${at(p90)} - ${at(p50)})` }} />
        <span className="wb-st-range-dot" style={{ left: at(p50) }} />
      </span>
      <span className="wb-num">{formatDurationMs(p50)}</span>
      <span className="wb-num wb-st-dim">{formatDurationMs(p90)}</span>
    </span>
  );
}

function Tags({ tags }: { tags: StatsTag[] }) {
  if (tags.length === 0) return null;
  return (
    <span className="wb-st-tags">
      {tags.map((tag) => <span key={tag.label} className={cx("wb-st-tag", `is-${tag.tone}`)}>{tag.label}</span>)}
    </span>
  );
}

function CostCell({ summary, currency, priced }: { summary: StatsSummary; currency: UpstreamPricing["currency"]; priced: boolean }) {
  if (!priced && summary.cost === 0) {
    return summary.success > 0 ? <span className="wb-st-dim">未定价</span> : <span className="wb-st-dim">—</span>;
  }
  return (
    <span className="wb-st-stack">
      <span className="wb-num">{formatMoney(summary.cost, currency)}</span>
      {summary.unpricedImages > 0 ? <span className="wb-st-sub">{summary.unpricedImages} 张未定价</span> : null}
    </span>
  );
}

// ---------- request log ----------

export function WbStatsLog({
  runs,
  pricing,
  now,
  nameOf,
  onCopy,
}: {
  runs: UpstreamRun[];
  pricing: UpstreamPricing;
  now: number;
  nameOf: (key: string) => string;
  onCopy: (text: string) => void;
}) {
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const shown = runs.slice(0, limit);
  if (runs.length === 0) return <p className="wb-st-table-empty">没有符合条件的请求。</p>;
  return (
    <>
      <table className="wb-st-table is-log">
        <colgroup>
          <col className="c-time" />
          <col className="c-up" />
          <col className="c-model" />
          <col className="c-tier" />
          <col className="c-status" />
          <col className="c-num" />
          <col className="c-num" />
          <col className="c-num" />
        </colgroup>
        <thead>
          <tr>
            <th>时间</th>
            <th>上游</th>
            <th>模型</th>
            <th>档位</th>
            <th>状态</th>
            <th className="is-num">耗时</th>
            <th className="is-num" title="流式请求收到第一张预览图用了多久">首帧</th>
            <th className="is-num">花费</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((run) => {
            const expandable = run.outcome === "failure" && !!run.error;
            const expanded = expandable && open === run.id;
            const cost = runCost(run, pricing);
            return (
              <Fragment key={run.id}>
                <tr
                  className={cx(expandable && "is-expandable", expanded && "is-open")}
                  onClick={expandable ? () => setOpen(expanded ? null : run.id) : undefined}
                >
                  <td className="wb-num wb-st-dim">{formatRunTime(run.at, now)}</td>
                  <td>
                    <span className="wb-st-cell">
                      <span className="wb-st-ellipsis">{nameOf(upstreamKey(run))}</span>
                      {run.fallback ? <span className="wb-st-mini">备用</span> : null}
                    </span>
                  </td>
                  <td><span className="wb-st-ellipsis wb-st-mono">{run.model || "—"}</span></td>
                  <td><span className="wb-st-tier" title={run.size || undefined}>{run.tier}</span></td>
                  <td>
                    <span className="wb-st-cell">
                      {expandable ? (
                        <button
                          type="button"
                          className="wb-st-expand"
                          aria-expanded={expanded}
                          aria-label={expanded ? "收起报错" : "展开报错"}
                          onClick={(event) => {
                            event.stopPropagation();
                            setOpen(expanded ? null : run.id);
                          }}
                        >
                          <ChevronRight className="wb-xs" />
                        </button>
                      ) : null}
                      <RunStatus run={run} />
                    </span>
                  </td>
                  <td className="is-num wb-num">{run.outcome === "cancelled" ? <span className="wb-st-dim">—</span> : formatDurationMs(run.durationMs)}</td>
                  <td className="is-num wb-num wb-st-dim">{formatDurationMs(run.firstFrameMs)}</td>
                  <td className="is-num wb-num">{cost !== undefined ? formatMoney(cost, pricing.currency) : <span className="wb-st-dim">—</span>}</td>
                </tr>
                {expanded ? (
                  <tr className="wb-st-detail">
                    <td colSpan={8}>
                      <RunErrorDetail run={run} onCopy={onCopy} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {runs.length > limit ? (
        <div className="wb-st-more">
          <button type="button" className="wb-btn is-sm" onClick={() => setLimit(limit + PAGE)}>
            再显示 {Math.min(PAGE, runs.length - limit)} 条
          </button>
          <span className="wb-st-dim">共 {formatCount(runs.length)} 条，已显示 {formatCount(limit)} 条</span>
        </div>
      ) : null}
    </>
  );
}

function RunStatus({ run }: { run: UpstreamRun }) {
  const extra = run.attempt > 1 ? <span className="wb-st-mini">第 {run.attempt} 次</span> : null;
  if (run.outcome === "success") {
    return <><span className="wb-st-status is-ok"><i />成功</span>{extra}</>;
  }
  if (run.outcome === "cancelled") {
    return <><span className="wb-st-status is-muted"><i />已取消</span>{extra}</>;
  }
  const known = run.errorKind && run.errorKind !== "unknown";
  return (
    <>
      <span className="wb-st-status is-bad" title={run.error}>
        <i />
        <span className="wb-st-ellipsis">{known ? failureKindTitle(run.errorKind) : (run.error || "失败")}</span>
      </span>
      {run.status ? <span className="wb-st-code wb-num">{run.status}</span> : null}
      {extra}
    </>
  );
}

function RunErrorDetail({ run, onCopy }: { run: UpstreamRun; onCopy: (text: string) => void }) {
  const info = describeUpstreamError(run.error);
  const meta = [
    `第 ${run.attempt} 次请求`,
    run.fallback ? "备用上游" : "",
    run.size,
    run.quality,
    run.mode === "edit" ? "编辑" : "生成",
  ].filter(Boolean).join(" · ");
  return (
    <div className="wb-st-err">
      {info ? <p className="wb-st-err-hint"><strong>{info.title}</strong>{info.hint}</p> : null}
      <pre className="wb-st-err-raw">{run.error}</pre>
      <div className="wb-st-err-foot">
        <span className="wb-st-dim">{meta}</span>
        <button type="button" className="wb-btn-ghost" onClick={() => onCopy(run.error ?? "")}>
          <Copy className="wb-sm" />复制原文
        </button>
      </div>
    </div>
  );
}

// ---------- upstreams ----------

export function WbStatsUpstreams({
  groups,
  pricing,
  selected,
  onPick,
}: {
  groups: UpstreamStatsGroup[];
  pricing: UpstreamPricing;
  selected: string;
  onPick: (key: string) => void;
}) {
  const max = Math.max(0, ...groups.map((group) => group.p90 ?? group.p50 ?? 0));
  return (
    <table className="wb-st-table is-groups">
      <colgroup>
        <col className="c-name" />
        <col className="c-count" />
        <col className="c-rate" />
        <col className="c-dur" />
        <col className="c-count" />
        <col className="c-cost" />
      </colgroup>
      <thead>
        <tr>
          <th>上游</th>
          <th className="is-num">请求</th>
          <th>成功率</th>
          <th>耗时 <span className="wb-st-dim">中位 · P90</span></th>
          <th className="is-num">出图</th>
          <th className="is-num">花费</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => {
          const priced = !!pricing.prices[group.key];
          const isSelected = selected === group.key;
          return (
            <tr
              key={group.key}
              className={cx("is-pickable", isSelected && "is-selected")}
              tabIndex={0}
              aria-current={isSelected || undefined}
              onClick={() => onPick(isSelected ? "" : group.key)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                onPick(isSelected ? "" : group.key);
              }}
              title={isSelected ? "点一下看全部上游" : "点一下只看这个上游"}
            >
              <td>
                <span className="wb-st-name">
                  <span className="wb-st-name-line">
                    <strong className="wb-st-ellipsis">{group.name}</strong>
                    {group.removed ? <span className="wb-st-mini">已删除</span> : null}
                  </span>
                  <span className="wb-st-sub wb-st-ellipsis">
                    {[group.host, group.models.slice(0, 2).join("、")].filter(Boolean).join(" · ")}
                  </span>
                  <Tags tags={group.tags} />
                </span>
              </td>
              <td className="is-num">
                <span className="wb-st-stack">
                  <span className="wb-num">{formatCount(group.requests)}</span>
                  {group.failure > 0 ? <span className="wb-st-sub">失败 {formatCount(group.failure)}</span> : null}
                </span>
              </td>
              <td><RateMeter rate={group.successRate} /></td>
              <td><DurationRange summary={group} max={max} /></td>
              <td className="is-num wb-num">{formatCount(group.success)}</td>
              <td className="is-num"><CostCell summary={group} currency={pricing.currency} priced={priced} /></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ---------- models ----------

export function WbStatsModels({ groups, pricing }: { groups: ModelStatsGroup[]; pricing: UpstreamPricing }) {
  const max = Math.max(0, ...groups.map((group) => group.p90 ?? group.p50 ?? 0));
  const anyPrice = Object.keys(pricing.prices).length > 0;
  return (
    <table className="wb-st-table is-groups">
      <colgroup>
        <col className="c-name" />
        <col className="c-count" />
        <col className="c-rate" />
        <col className="c-dur" />
        <col className="c-count" />
        <col className="c-cost" />
      </colgroup>
      <thead>
        <tr>
          <th>模型</th>
          <th className="is-num">请求</th>
          <th>成功率</th>
          <th>耗时 <span className="wb-st-dim">中位 · P90</span></th>
          <th className="is-num">出图</th>
          <th className="is-num">花费</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => (
          <tr key={group.key}>
            <td>
              <span className="wb-st-name">
                <strong className="wb-st-ellipsis wb-st-mono">{group.name}</strong>
                <span className="wb-st-sub wb-st-ellipsis">{group.upstreams.join("、")}</span>
              </span>
            </td>
            <td className="is-num">
              <span className="wb-st-stack">
                <span className="wb-num">{formatCount(group.requests)}</span>
                {group.failure > 0 ? <span className="wb-st-sub">失败 {formatCount(group.failure)}</span> : null}
              </span>
            </td>
            <td><RateMeter rate={group.successRate} /></td>
            <td><DurationRange summary={group} max={max} /></td>
            <td className="is-num wb-num">{formatCount(group.success)}</td>
            <td className="is-num"><CostCell summary={group} currency={pricing.currency} priced={anyPrice} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------- failure causes ----------

// 失败按原因排开：条形按次数比长短，旁边是占全部失败的比例。点一行到请求日志里看这类失败。
export function WbStatsFailures({
  groups,
  now,
  nameOf,
  onPick,
}: {
  groups: FailureKindGroup[];
  now: number;
  nameOf: (key: string) => string;
  onPick: (kind: string) => void;
}) {
  if (groups.length === 0) return <p className="wb-st-table-empty">这段时间没有失败的请求。</p>;
  const max = groups[0].count;
  return (
    <table className="wb-st-table is-groups is-fail">
      <colgroup>
        <col className="c-name" />
        <col className="c-share" />
        <col className="c-count" />
        <col className="c-from" />
        <col className="c-when" />
      </colgroup>
      <thead>
        <tr>
          <th>原因</th>
          <th>占失败的比例</th>
          <th className="is-num">次数</th>
          <th>主要来自</th>
          <th className="is-num">最近一次</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => {
          const hint = describeUpstreamError(group.sample)?.hint ?? "";
          return (
            <tr
              key={group.kind}
              className="is-pickable"
              tabIndex={0}
              title="在请求日志里看这类失败"
              onClick={() => onPick(group.kind)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                onPick(group.kind);
              }}
            >
              <td>
                <span className="wb-st-name">
                  <span className="wb-st-name-line">
                    <strong className="wb-st-ellipsis">{group.title}</strong>
                    {group.status ? <span className="wb-st-code wb-num">{group.status}</span> : null}
                  </span>
                  {hint ? <span className="wb-st-sub wb-st-clamp">{hint}</span> : null}
                </span>
              </td>
              <td>
                <span className="wb-st-share">
                  <span className="wb-st-share-bar" aria-hidden="true">
                    <span style={{ width: `${Math.max(2, (group.count / (max || 1)) * 100)}%` }} />
                  </span>
                  <span className="wb-num">{formatRate(group.share)}</span>
                </span>
              </td>
              <td className="is-num wb-num">{formatCount(group.count)}</td>
              <td>
                <span className="wb-st-from">
                  {group.upstreams.slice(0, 3).map((item) => (
                    <span key={item.key} className="wb-st-from-item">
                      <span className="wb-st-ellipsis">{nameOf(item.key)}</span>
                      <span className="wb-num wb-st-dim">{formatCount(item.count)}</span>
                    </span>
                  ))}
                  {group.upstreams.length > 3 ? <span className="wb-st-dim">等 {group.upstreams.length} 个</span> : null}
                </span>
              </td>
              <td className="is-num wb-num wb-st-dim">{formatLastSeen(group.lastAt, now)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

