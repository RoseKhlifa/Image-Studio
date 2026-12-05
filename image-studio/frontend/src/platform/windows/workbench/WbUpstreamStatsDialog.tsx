import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import {
  Activity, ChartColumn, ChevronDown, CircleAlert, CircleCheck, Coins, Info, Lightbulb, LoaderCircle,
  OctagonAlert, RefreshCw, Server, ShieldCheck, Timer, Trash2, TriangleAlert, Trophy, X, Zap,
} from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import {
  formatMoney,
  hasAnyPrice,
  loadUpstreamPricing,
  saveUpstreamPricing,
  type UpstreamPricing,
} from "../../../lib/upstreamPricing";
import { upstreamHost, upstreamKey, type UpstreamRun } from "../../../lib/upstreamRuns";
import {
  clearUpstreamRuns,
  loadUpstreamRuns,
  onUpstreamRunsChanged,
  UPSTREAM_RUN_RETENTION_MS,
} from "../../../lib/upstreamRunStore";
import {
  bucketRuns,
  buildUpstreamStatsReport,
  failureKindTitle,
  formatCount,
  formatDurationMs,
  formatRate,
  groupFailuresByKind,
  groupRunsByModel,
  groupRunsByUpstream,
  STATS_RANGES,
  statsWindow,
  summarizeRuns,
  type StatsInsight,
  type StatsRange,
  type StatsSummary,
} from "../../../lib/upstreamStats";
import { wbConfirm } from "./WbConfirm";
import { WbDialog } from "./WbDialog";
import { WbStatsChart, type ChartMetric } from "./WbStatsChart";
import { WbStatsPricingDialog, type PricingRow } from "./WbStatsPricingDialog";
import { WbStatsFailures, WbStatsLog, WbStatsModels, WbStatsUpstreams } from "./WbStatsTables";
import { Flyout, MenuItem, MenuSeparator, Seg, cx, useFlyout } from "./wbPrimitives";
import "./wb-stats.css";

// 上游统计弹窗：标题栏右上角的图标、上游下拉里的「统计」、设置的上游页和 macOS 的
// 「显示」菜单都能打开。每个发往上游的请求记一条（upstreamRuns.ts），这里按时间范围和
// 上游筛出来：上面是四个指标（点哪个，下面的图就画哪个）和建议，下面是上游、模型、
// 失败原因的对比表和逐条的请求日志。记录有新的就自动刷新。

type TableTab = "upstreams" | "models" | "failures" | "log";
type LogFilter = "all" | "failure" | "success";
type ViewPrefs = { range: StatsRange; metric: ChartMetric; tab: TableTab };

const VIEW_KEY = "gptcodex.upstreamStatsView";
const METRICS: ChartMetric[] = ["requests", "rate", "latency", "cost"];
const TABS: TableTab[] = ["upstreams", "models", "failures", "log"];
const DEFAULT_VIEW: ViewPrefs = { range: "7d", metric: "requests", tab: "upstreams" };
const EMPTY_RUNS: UpstreamRun[] = [];
// 新记录一条条进来时攒一下再读。
const RELOAD_DELAY_MS = 500;

function readView(): ViewPrefs {
  try {
    const raw = JSON.parse(window.localStorage.getItem(VIEW_KEY) ?? "null") as Partial<ViewPrefs> | null;
    if (!raw || typeof raw !== "object") return DEFAULT_VIEW;
    return {
      range: STATS_RANGES.some((item) => item.value === raw.range) ? (raw.range as StatsRange) : DEFAULT_VIEW.range,
      metric: METRICS.includes(raw.metric as ChartMetric) ? (raw.metric as ChartMetric) : DEFAULT_VIEW.metric,
      tab: TABS.includes(raw.tab as TableTab) ? (raw.tab as TableTab) : DEFAULT_VIEW.tab,
    };
  } catch {
    return DEFAULT_VIEW;
  }
}

function writeView(view: ViewPrefs) {
  try {
    window.localStorage.setItem(VIEW_KEY, JSON.stringify(view));
  } catch {
    // 存不了就只在这次打开时记住。
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function WbUpstreamStatsDialog() {
  const close = useStudioStore((state) => state.closeUpstreamStats);
  const profiles = useStudioStore((state) => state.profiles);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [view, setView] = useState<ViewPrefs>(readView);
  const [selected, setSelected] = useState("");
  const [logFilter, setLogFilter] = useState<LogFilter>("all");
  const [logKind, setLogKind] = useState("");
  const [pricing, setPricing] = useState<UpstreamPricing>(() => loadUpstreamPricing());
  const [pricingOpen, setPricingOpen] = useState(false);
  const [runs, setRuns] = useState<UpstreamRun[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [spinning, setSpinning] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const seqRef = useRef(0);
  const upFlyout = useFlyout();

  const updateView = (patch: Partial<ViewPrefs>) => {
    const next = { ...view, ...patch };
    setView(next);
    writeView(next);
  };

  // 一次读出保留期内的全部记录，换时间范围只在内存里筛。
  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    const at = Date.now();
    try {
      const next = await loadUpstreamRuns(at - UPSTREAM_RUN_RETENTION_MS);
      if (seq !== seqRef.current) return;
      setRuns(next);
      setLoadError("");
      setNow(Date.now());
    } catch (error) {
      if (seq !== seqRef.current) return;
      setLoadError(errorText(error));
    }
  }, []);

  useEffect(() => {
    void reload();
    let timer = 0;
    const off = onUpstreamRunsChanged(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void reload(), RELOAD_DELAY_MS);
    });
    // 「今天」「24 小时」的窗口跟着时间往前走。
    const tick = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      off();
      window.clearTimeout(timer);
      window.clearInterval(tick);
      seqRef.current += 1;
    };
  }, [reload]);

  const refresh = () => {
    setSpinning(true);
    const started = Date.now();
    void reload().finally(() => {
      // 读得太快时转一下再停，让人看得出刷新过。
      window.setTimeout(() => setSpinning(false), Math.max(0, 450 - (Date.now() - started)));
    });
  };

  const allRuns = runs ?? EMPTY_RUNS;
  const profileRefs = useMemo(() => profiles.map((profile) => ({ id: profile.id, name: profile.name })), [profiles]);
  const frame = useMemo(() => statsWindow(view.range, now), [view.range, now]);
  const rangeRuns = useMemo(
    () => allRuns.filter((run) => run.at >= frame.start && run.at < frame.end),
    [allRuns, frame],
  );
  const report = useMemo(
    () => buildUpstreamStatsReport(rangeRuns, { pricing, profiles: profileRefs, now }),
    [rangeRuns, pricing, profileRefs, now],
  );
  // 筛选菜单和名字用保留期内的全部上游，换了时间范围也不会丢。
  const allGroups = useMemo(() => groupRunsByUpstream(allRuns, pricing, profileRefs), [allRuns, pricing, profileRefs]);
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of allGroups) map.set(group.key, group.name);
    return map;
  }, [allGroups]);
  const nameOf = useCallback((key: string) => names.get(key) ?? key.replace(/^(profile|host):/, ""), [names]);
  const rangeCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const group of report.upstreams) map.set(group.key, group.requests);
    return map;
  }, [report]);

  const scoped = useMemo(
    () => (selected ? rangeRuns.filter((run) => upstreamKey(run) === selected) : rangeRuns),
    [rangeRuns, selected],
  );
  const summary = useMemo(() => (selected ? summarizeRuns(scoped, pricing) : report.summary), [selected, scoped, pricing, report]);
  const points = useMemo(() => bucketRuns(scoped, frame, pricing), [scoped, frame, pricing]);
  const models = useMemo(
    () => (selected ? groupRunsByModel(scoped, pricing, nameOf) : report.models),
    [selected, scoped, pricing, nameOf, report],
  );
  const failures = useMemo(() => groupFailuresByKind(scoped), [scoped]);
  const logRuns = useMemo(() => scoped.filter((run) => {
    if (logKind) return run.outcome === "failure" && (run.errorKind || "unknown") === logKind;
    return logFilter === "all" || run.outcome === logFilter;
  }), [scoped, logFilter, logKind]);
  // 选中的上游相关的建议排在前面。
  const insights = useMemo(() => {
    if (!selected) return report.insights;
    const mine = report.insights.filter((item) => item.upstreamKey === selected);
    return [...mine, ...report.insights.filter((item) => item.upstreamKey !== selected)];
  }, [report, selected]);

  const pricingRows = useMemo<PricingRow[]>(() => {
    const rows: PricingRow[] = profiles.map((profile) => ({
      key: `profile:${profile.id}`,
      name: profile.name.trim() || "未命名上游",
      sub: [upstreamHost(profile.baseURL), profile.imageModelID].filter(Boolean).join(" · "),
    }));
    const seen = new Set(rows.map((row) => row.key));
    for (const group of allGroups) {
      if (seen.has(group.key)) continue;
      rows.push({ key: group.key, name: group.name, sub: group.host, removed: group.removed });
    }
    return rows;
  }, [profiles, allGroups]);

  const pickUpstream = (key: string) => {
    setSelected(key);
    upFlyout.close();
  };

  const showFailuresOf = (kind: string) => {
    setLogKind(kind);
    setLogFilter("failure");
    updateView({ tab: "log" });
  };

  const savePricing = (next: UpstreamPricing) => {
    saveUpstreamPricing(next);
    setPricing(loadUpstreamPricing());
    setPricingOpen(false);
    pushToast("单价已保存", "success");
  };

  const copyText = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => pushToast("已复制到剪贴板", "success"),
      (error) => pushToast(`复制失败：${errorText(error)}`, "error"),
    );
  };

  const clearAll = async () => {
    const ok = await wbConfirm({
      title: "清空统计记录？",
      message: "所有上游的请求记录都会删掉，成功率、耗时和花费从头开始统计。单价设置会保留。",
      confirmLabel: "清空",
      danger: true,
    });
    if (!ok) return;
    try {
      const removed = await clearUpstreamRuns();
      setSelected("");
      setLogKind("");
      pushToast(removed > 0 ? `已清空 ${formatCount(removed)} 条记录` : "没有可清空的记录", "success");
    } catch (error) {
      pushToast(`清空失败：${errorText(error)}`, "error");
    }
  };

  const range = STATS_RANGES.find((item) => item.value === view.range) ?? STATS_RANGES[2];
  const hasData = allRuns.length > 0;
  const subtitle = runs === null
    ? "正在读取记录"
    : !hasData
      ? "每个发往上游的请求：成败、耗时和花费"
      : selected
        ? `${range.long} · 只看「${nameOf(selected)}」`
        : `${range.long} · ${report.upstreams.length} 个上游 · ${formatCount(report.summary.requests)} 个请求`;

  let body: React.ReactNode;
  if (runs === null) {
    body = loadError ? (
      <div className="wb-st-empty">
        <span className="wb-st-empty-icon is-danger" aria-hidden="true"><CircleAlert /></span>
        <h3>读取统计失败</h3>
        <p className="wb-st-mono">{loadError}</p>
        <button type="button" className="wb-btn" onClick={refresh}>
          <RefreshCw className="wb-sm" />再试一次
        </button>
      </div>
    ) : (
      <div className="wb-st-loading">
        <LoaderCircle className="wb-sm wb-spin" />正在读取统计
      </div>
    );
  } else if (!hasData) {
    body = <StatsOnboarding onSetPrices={() => setPricingOpen(true)} />;
  } else {
    body = (
      <>
        <div className="wb-st-tools">
          <Seg
            size="sm"
            value={view.range}
            options={STATS_RANGES.map((item) => ({ value: item.value, label: item.label }))}
            onChange={(value) => updateView({ range: value })}
            ariaLabel="时间范围"
          />
          <span className="wb-st-upf-wrap">
            <button
              type="button"
              className={cx("wb-combo wb-st-upf", selected && "is-active")}
              data-tip="只看某个上游"
              {...upFlyout.anchorProps}
            >
              <Server className="wb-xs" />
              <span>{selected ? nameOf(selected) : "全部上游"}</span>
              <ChevronDown className="wb-xs" />
            </button>
            {selected ? (
              <button type="button" className="wb-icon-btn is-sm" aria-label="看全部上游" data-tip="看全部上游" onClick={() => setSelected("")}>
                <X className="wb-sm" />
              </button>
            ) : null}
          </span>
          <Flyout anchorRef={upFlyout.anchorRef} open={upFlyout.open} onClose={upFlyout.close} ariaLabel="上游" className="wb-st-upf-menu">
            <MenuItem checked={!selected} meta={formatCount(report.summary.requests)} onSelect={() => pickUpstream("")}>全部上游</MenuItem>
            <MenuSeparator />
            {allGroups.map((group) => (
              <MenuItem
                key={group.key}
                checked={selected === group.key}
                meta={formatCount(rangeCounts.get(group.key) ?? 0)}
                onSelect={() => pickUpstream(group.key)}
              >
                {group.removed ? `${group.name}（已删除）` : group.name}
              </MenuItem>
            ))}
          </Flyout>
          <div className="wb-st-tools-end">
            {loadError ? (
              <span className="wb-st-warn" data-tip={`刷新失败|${loadError}`}>
                <TriangleAlert className="wb-xs" />刷新失败
              </span>
            ) : null}
            <button type="button" className="wb-icon-btn is-sm" aria-label="刷新" data-tip="刷新" onClick={refresh}>
              <RefreshCw className={cx("wb-sm", spinning && "wb-spin")} />
            </button>
            <button type="button" className="wb-btn is-sm" onClick={() => setPricingOpen(true)}>
              <Coins className="wb-sm" />单价
            </button>
          </div>
        </div>

        <div className="wb-st-scroll wb-scroll">
          <section className="wb-st-overview">
            <div className="wb-st-card wb-st-main">
              <KpiRow summary={summary} pricing={pricing} metric={view.metric} onPick={(metric) => updateView({ metric })} />
              <WbStatsChart
                window={frame}
                points={points}
                metric={view.metric}
                currency={pricing.currency}
                unpriced={!hasAnyPrice(pricing)}
                onSetPrices={() => setPricingOpen(true)}
              />
            </div>
            <Insights
              insights={insights}
              selected={selected}
              onPick={setSelected}
              onSetPrices={() => setPricingOpen(true)}
            />
          </section>

          <section className="wb-st-card wb-st-tables" aria-label="明细">
            <div className="wb-st-tables-head">
              <Seg
                size="sm"
                value={view.tab}
                options={[
                  { value: "upstreams", label: <>上游<span className="wb-st-count wb-num">{report.upstreams.length}</span></> },
                  { value: "models", label: <>模型<span className="wb-st-count wb-num">{models.length}</span></> },
                  { value: "failures", label: <>失败原因<span className="wb-st-count wb-num">{failures.length}</span></> },
                  { value: "log", label: <>请求日志<span className="wb-st-count wb-num">{formatCount(scoped.length)}</span></> },
                ]}
                onChange={(value) => updateView({ tab: value })}
                ariaLabel="明细"
              />
              <div className="wb-st-tables-acts">
                {view.tab === "log" ? (
                  logKind ? (
                    <span className="wb-st-chip">
                      <span>只看「{failureKindTitle(logKind)}」</span>
                      <button type="button" aria-label="看全部请求" data-tip="看全部请求" onClick={() => {
                        setLogKind("");
                        setLogFilter("all");
                      }}>
                        <X className="wb-xs" />
                      </button>
                    </span>
                  ) : (
                    <Seg
                      size="sm"
                      value={logFilter}
                      options={[
                        { value: "all", label: "全部" },
                        { value: "failure", label: "失败" },
                        { value: "success", label: "成功" },
                      ]}
                      onChange={setLogFilter}
                      ariaLabel="按结果筛选"
                    />
                  )
                ) : (
                  <span className="wb-hint">
                    {view.tab === "upstreams"
                      ? selected ? "再点一次选中的行，看全部上游" : "点一行只看这个上游"
                      : view.tab === "models" ? "按请求里的模型名汇总" : "点一行在请求日志里看这类失败"}
                  </span>
                )}
              </div>
            </div>
            {view.tab === "upstreams" ? (
              report.upstreams.length > 0
                ? <WbStatsUpstreams groups={report.upstreams} pricing={pricing} selected={selected} onPick={setSelected} />
                : <p className="wb-st-table-empty">这段时间没有请求。</p>
            ) : view.tab === "models" ? (
              models.length > 0
                ? <WbStatsModels groups={models} pricing={pricing} />
                : <p className="wb-st-table-empty">这段时间没有请求。</p>
            ) : view.tab === "failures" ? (
              <WbStatsFailures groups={failures} now={now} nameOf={nameOf} onPick={showFailuresOf} />
            ) : (
              <WbStatsLog
                key={`${selected}|${view.range}|${logFilter}|${logKind}`}
                runs={logRuns}
                pricing={pricing}
                now={now}
                nameOf={nameOf}
                onCopy={copyText}
              />
            )}
          </section>

          <div className="wb-st-foot">
            <span><ShieldCheck className="wb-xs" />记录只存在这台设备上，保留 90 天，不含提示词、图片和密钥。</span>
            <button type="button" className="wb-btn-ghost is-danger" onClick={() => void clearAll()}>
              <Trash2 className="wb-sm" />清空记录
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <WbDialog
      open
      onClose={close}
      title="上游统计"
      subtitle={subtitle}
      icon={<Activity />}
      width={1040}
      height={780}
      surface="window"
      className="wb-st-dlg"
      bodyClassName="wb-st-body"
    >
      {body}
      {pricingOpen ? (
        <WbStatsPricingDialog
          rows={pricingRows}
          pricing={pricing}
          onSave={savePricing}
          onClose={() => setPricingOpen(false)}
        />
      ) : null}
    </WbDialog>
  );
}

// ---------- KPI tiles ----------

function KpiRow({ summary, pricing, metric, onPick }: {
  summary: StatsSummary;
  pricing: UpstreamPricing;
  metric: ChartMetric;
  onPick: (metric: ChartMetric) => void;
}) {
  const finished = summary.success + summary.failure;
  const priced = hasAnyPrice(pricing);
  const tiles: Array<{ metric: ChartMetric; icon: React.ReactNode; label: string; value: string; sub: string }> = [
    {
      metric: "requests",
      icon: <ChartColumn />,
      label: "请求",
      value: formatCount(summary.requests),
      sub: summary.requests === 0
        ? "这段时间没有请求"
        : [`失败 ${formatCount(summary.failure)}`, summary.cancelled > 0 ? `取消 ${formatCount(summary.cancelled)}` : ""].filter(Boolean).join(" · "),
    },
    {
      metric: "rate",
      icon: <CircleCheck />,
      label: "成功率",
      value: formatRate(summary.successRate),
      sub: finished > 0 ? `成功 ${formatCount(summary.success)} / ${formatCount(finished)}` : "还没有结果",
    },
    {
      metric: "latency",
      icon: <Timer />,
      label: "中位耗时",
      value: formatDurationMs(summary.p50),
      sub: summary.p50 === null
        ? "没有成功的请求"
        : [`P90 ${formatDurationMs(summary.p90)}`, summary.firstFrameP50 !== null ? `首帧 ${formatDurationMs(summary.firstFrameP50)}` : ""].filter(Boolean).join(" · "),
    },
    {
      metric: "cost",
      icon: <Coins />,
      label: "估算花费",
      value: priced ? formatMoney(summary.cost, pricing.currency) : "—",
      // 窗口最窄时卡片只有一百多像素宽，有未定价的就省掉「出图」两个字。
      sub: !priced
        ? "还没有设置单价"
        : summary.unpricedImages > 0
          ? `${formatCount(summary.success)} 张 · ${formatCount(summary.unpricedImages)} 张未定价`
          : `出图 ${formatCount(summary.success)} 张`,
    },
  ];
  return (
    <div className="wb-st-kpis" role="group" aria-label="图表显示的指标">
      {tiles.map((tile) => (
        <button
          key={tile.metric}
          type="button"
          className="wb-st-kpi"
          aria-pressed={metric === tile.metric}
          onClick={() => onPick(tile.metric)}
        >
          <span className="wb-st-kpi-label">{tile.icon}{tile.label}</span>
          <span className="wb-st-kpi-value">{tile.value}</span>
          <span className="wb-st-kpi-sub" title={tile.sub}>{tile.sub}</span>
        </button>
      ))}
    </div>
  );
}

// ---------- insights ----------

const TONE_ICONS = {
  good: CircleCheck,
  warn: TriangleAlert,
  bad: OctagonAlert,
  info: Info,
} as const;

function Insights({ insights, selected, onPick, onSetPrices }: {
  insights: StatsInsight[];
  selected: string;
  onPick: (key: string) => void;
  onSetPrices: () => void;
}) {
  return (
    <aside className="wb-st-card wb-st-insights" aria-label="建议">
      <div className="wb-st-ins-head">
        <Lightbulb className="wb-sm" />
        <span>建议</span>
        {insights.length > 0 ? <span className="wb-st-count wb-num">{insights.length}</span> : null}
      </div>
      <div className="wb-st-ins-list wb-scroll">
        {insights.length === 0 ? (
          <div className="wb-st-ins-calm">
            <CircleCheck />
            <b>暂时没有要提醒的</b>
            <span>请求多一些之后，这里会比较各个上游的稳定性、速度和花费。</span>
          </div>
        ) : insights.map((insight) => {
          const featured = insight.id.startsWith("recommend:");
          // 推荐后面的两种备选：更省、更快。
          const alt = insight.id.startsWith("cheaper:") ? Coins : insight.id.startsWith("faster:") ? Zap : null;
          const Icon = featured ? Trophy : alt ?? TONE_ICONS[insight.tone];
          const canPick = !!insight.upstreamKey && insight.upstreamKey !== selected;
          return (
            <div key={insight.id} className={cx("wb-st-ins", `is-${insight.tone}`, featured && "is-featured", alt && "is-alt")}>
              <Icon className="wb-st-ins-icon" aria-hidden="true" />
              <div className="wb-st-ins-body">
                <div className="wb-st-ins-title">{insight.title}</div>
                <p className="wb-st-ins-text">{insight.text}</p>
                {insight.action === "pricing" || canPick ? (
                  <div className="wb-st-ins-acts">
                    {insight.action === "pricing" ? (
                      <button type="button" className="wb-link" onClick={onSetPrices}>设置单价</button>
                    ) : null}
                    {canPick ? (
                      <button type="button" className="wb-link" onClick={() => onPick(insight.upstreamKey as string)}>只看这个上游</button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}

// ---------- first run ----------

function StatsOnboarding({ onSetPrices }: { onSetPrices: () => void }) {
  return (
    <div className="wb-st-empty">
      <span className="wb-st-empty-icon" aria-hidden="true"><ChartColumn /></span>
      <h3>还没有统计数据</h3>
      <p>之后每次生图，发往上游的每个请求（包括重试和备用上游）都会记在这里，用来比较哪个上游更稳、更快、更省。</p>
      <ul className="wb-st-points">
        <li>
          <CircleCheck />
          <b>成功率</b>
          <span>失败按原因分开：限流、超时、审核、余额不足……</span>
        </li>
        <li>
          <Timer />
          <b>耗时</b>
          <span>中位数和 P90，看出谁快、谁忽快忽慢</span>
        </li>
        <li>
          <Coins />
          <b>花费</b>
          <span>按 1K / 2K / 4K 填每张的单价，估算各上游花了多少</span>
        </li>
      </ul>
      <button type="button" className="wb-btn" onClick={onSetPrices}>
        <Coins className="wb-sm" />先填单价
      </button>
      <p className="wb-st-empty-foot"><ShieldCheck className="wb-xs" />记录只存在这台设备上，保留 90 天，不含提示词、图片和密钥。</p>
    </div>
  );
}
