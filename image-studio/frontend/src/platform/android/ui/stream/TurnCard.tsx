import { ThinkCard } from "../agent/ThinkCard";
import { understand, useAgent } from "../../../../state/androidAgent";
import { useEffect, useRef, useState } from "react";
import { Download, Ellipsis, Heart, Image, Pencil, RefreshCw, RotateCcw, Sparkles, Square } from "lucide-react";
import { qualityLabel, sizeLabel } from "../../../../components/history/historyLabels";
import { historyPreviewSrc, useBlobURL, dataURLFromBase64 } from "../../../../lib/images";
import { describeUpstreamError, upstreamErrorHeadline } from "../../../../lib/upstreamErrors";
import { buildLiveRunSlots, buildFinishedRunSlots, type BatchGridSlot } from "../../../../state/runGridSlots";
import { latestStreamPreview, streamPreviewItemsFromPreviews } from "../../../../state/studioStore.streamPreview";
import { useStudioStore } from "../../../../state/studioStore";
import { useStudioFields } from "../../../../state/useStudioFields";
import type { HistoryItem, SourceImage } from "../../../../types/domain";
import { useChat, type Turn } from "../contracts";
import { historyReferencePaths } from "../../../../lib/historyReferences";
import { ReadImageAsBase64 } from "../../../runtime/host";
import logo from "../brand-icon.png";
import { useResultActions } from "./Viewer";

function Thumb({ item }: { item: HistoryItem | SourceImage }) {
  const url = useBlobURL(("previewBlob" in item && item.previewBlob) || item.imageBlob);
  return <img loading="lazy" alt="" src={historyPreviewSrc(item, url) || undefined}/>;
}

// Imported photos have no parent history item. Load only visible references.
function PhotoReference({ path }: { path: string }) {
  const image = useRef<HTMLImageElement>(null);
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!image.current) return;
    let request = 0;
    const observer = new IntersectionObserver(([entry]) => {
      const current = ++request;
      if (!entry.isIntersecting) return setSrc("");
      void ReadImageAsBase64(path).then(raw => {
        if (request === current && raw) setSrc(dataURLFromBase64(raw));
      }).catch(() => { /* The original file may have been removed. */ });
    });
    observer.observe(image.current);
    return () => { request++; observer.disconnect(); };
  }, [path]);
  return <img ref={image} alt="原图" src={src || undefined}/>;
}

function Failure({ message, path, onRetry }: { message: string, path?: string, onRetry?: () => void }) {
  const { chat } = useChat();
  const info = describeUpstreamError(message);
  return <div className="isc-failure">
    <b>{info ? upstreamErrorHeadline(info) : "这次没画出来"}</b>
    <span>{info?.hint || "可能是网络或画图服务的问题，可以再试一次"}</span>
    <div>
      {onRetry && <button type="button" data-primary disabled={chat.busy || chat.running.has(chat.current)} onClick={onRetry}>
        <RotateCcw size={16}/>再试一次
      </button>}
      <button type="button" onClick={() => useStudioStore.getState().showRawError({ text: message, path })}>看看原因</button>
    </div>
  </div>;
}

function Suggestions({ item, prompts }: { item: HistoryItem; prompts: string[] }) {
  const { chat } = useChat();
  const pending = useAgent(s => !!s.controller);
  async function suggest(prompt: string) {
    const workspace = useStudioStore.getState().activeWorkspaceId;
    if (!await chat.attach(item)) return;
    const s = useStudioStore.getState();
    if (workspace !== s.activeWorkspaceId || s.currentImage?.id !== item.id ||
        !s.sources[0] || s.sources[0].path !== s.currentImage.savedPath) return;
    s.setField("prompt", prompt);
    await understand(prompt);
  }
  return <div className="isc-tools isc-suggest">{prompts.map(prompt =>
    <button type="button" key={prompt} disabled={pending || chat.busy || chat.running.has(chat.current)} onClick={() => suggest(prompt)}>
      <Sparkles size={14}/>{prompt}
    </button>)}</div>;
}

function ResultGrid({ slots, path, suggestions }: { suggestions?: string[]; slots: BatchGridSlot[], path?: string }) {
  const { chat, nav } = useChat();
  const actions = useResultActions();
  const liked = useAgent(s => s.liked?.[chat.current]);
  const [selected, select] = useState(liked || "");
  const [limit, setLimit] = useState(9);
  const items = slots.slice(0, limit).flatMap(slot => slot.type === "result" ? [slot.item] : []);
  const item = items.find(i => i.id === selected) ?? items[0];
  const blocked = chat.busy || chat.running.has(chat.current);
  return <>
    {item && <div className="isc-spec">{[sizeLabel(item.size),
      /^\d+x\d+$/.test(item.size) && !sizeLabel(item.size).includes("×") && item.size.replace("x", "×"),
      qualityLabel(item.quality), item.elapsedSec != null && `用时 ${Math.round(item.elapsedSec)} 秒`].filter(Boolean).join(" · ")}</div>}
    <div className="isc-results" data-single={slots.length === 1}
      style={{ gridTemplateColumns: `repeat(${slots.length === 1 ? 1 : slots.length <= 4 ? 2 : 3}, minmax(0, 1fr))` }}>
      {slots.slice(0, limit).map((slot, i) => {
        if (slot.type === "failed") return <Failure key={slot.id} message={slot.message} path={path}/>;
        if (slot.type === "pending") return <div className="isc-wait" key={slot.id}>等待中</div>;
        if (slot.type === "preview") return <div className="isc-preview" key={slot.item.id}><Thumb item={slot.item}/></div>;
        const target = slot.item;
        const picked = target.id === item?.id;
        return <div className="isc-tile" key={target.id}>
          <button type="button" aria-label={`查看第 ${i + 1} 张`} onClick={() => actions.open(target)}><Thumb item={target}/></button>
          {slots.length > 1 && <button type="button" className="isc-pick" aria-label={`选择第 ${i + 1} 张`}
            aria-pressed={picked} onClick={() => {
              select(target.id);
              useAgent.setState(s => ({ liked: { ...s.liked, [chat.current]: target.id } }));
            }}>
            <Heart size={14} strokeWidth={2} />{picked && <span>喜欢</span>}
          </button>}
        </div>;
      })}
    </div>
    {limit < slots.length && <button type="button" className="isc-btn" onClick={() => setLimit(limit + 9)}>查看更多</button>}
    {item && <>
      <div className="isc-tools isc-result-actions">
        <button type="button" data-primary disabled={blocked} onClick={() => actions.edit(item, false)}><Pencil size={16}/>接着改</button>
        <button type="button" disabled={blocked} onClick={() => chat.rerun(item)}><RefreshCw size={16}/>再画一次</button>
        <button type="button" aria-label={items.length > 1 ? `保存全部 ${items.length} 张` : "保存"} onClick={() => actions.save(items)}><Download size={20}/></button>
        <button type="button" aria-label="更多" onClick={() => nav.show({ kind: "actions", item })}><Ellipsis size={20}/></button>
      </div>
      {!!suggestions?.length && <Suggestions item={item} prompts={suggestions}/>}
    </>}
  </>;
}

function Running({ turn }: { turn: Turn }) {
  const { chat } = useChat();
  const s = useStudioFields(["activeWorkspaceId", "runSlots", "runningJobs", "streamPreviews", "jobsTotal",
    "jobsCompleted", "lastLogLine", "recentDurations", "progress", "mode", "quality", "size", "outputFormat"]);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.floor(Math.max((now - turn.at) / 1000, s.progress?.elapsed ?? 0)));
  const remaining = Math.round(s.recentDurations.reduce((a, b) => a + b, 0) / s.recentDurations.length - elapsed);
  const run = s.runSlots[s.activeWorkspaceId];
  const count = run?.count || Math.max(s.runningJobs.length, 1);
  const active = Object.fromEntries(Object.entries(s.streamPreviews).filter(([, p]) => s.runningJobs.includes(p.jobId)));
  const frame = latestStreamPreview(active)?.partialImageIndex ?? -1;
  const previews = streamPreviewItemsFromPreviews(active, { ...s, workspaceId: s.activeWorkspaceId, currentImage: null, prompt: turn.prompt });
  const loop = s.jobsTotal > count;
  const slots = buildLiveRunSlots(count, loop ? [] : turn.results, previews, { ...turn.failures, ...run?.failures });
  const single = count === 1 && (slots[0].type === "preview" || slots[0].type === "pending");
  const hasPreview = single && previews.length > 0;
  const pct = 100 * (s.jobsTotal > 1 ? s.jobsCompleted / s.jobsTotal : remaining > 0 ? elapsed / (elapsed + remaining) : 0);
  return <>
    <div className="isc-drawing" data-preview={hasPreview}>
      {hasPreview && <Thumb item={previews[0]}/>}
      {hasPreview && <div className="isc-draw-veil" aria-hidden="true" />}
      <div className="isc-draw-info"><div>
        <b>{/重试/.test(s.lastLogLine) ? "正在重试" : s.runningJobs.length ? "正在画" : "等待中"}
          {frame >= 0 && ` · 预览第 ${frame + 1} 帧`}{s.jobsTotal > 1 && ` · ${s.jobsCompleted}/${s.jobsTotal}`}</b>
        <span>已经 {elapsed} 秒{remaining > 0 && `，大约还要 ${remaining} 秒`}</span>
      </div><button type="button" onClick={() => chat.cancel()}><Square size={11} strokeWidth={2.2}/>不画了</button></div>
      <div className="isc-draw-bar"><i style={{ width: `${pct}%` }} /></div>
    </div>
    {!single && <ResultGrid slots={slots} path={turn.rawPath}/>}
    {loop && turn.results.length > 0 && <ResultGrid slots={turn.results.map(item => ({ type: "result", item }))}/>}
  </>;
}

type Reference = { item: HistoryItem, number: number };

export function TurnCard({ turn, references }: { turn: Turn, references: Map<string, Reference> }) {
  const { chat } = useChat();
  const running = turn.status === "running" && chat.running.has(turn.sessionId);
  const firstSource = useStudioStore(s => running ? s.sources[0] : undefined);
  const { results } = turn;
  const first = results[0] as (HistoryItem & { parentItemId?: string }) | undefined;
  const id = first?.parentItemId ?? (firstSource as (SourceImage & { originHistoryId?: string }) | undefined)?.originHistoryId;
  const ref = id ? references.get(id) : undefined;
  const thumb = ref?.item ?? firstSource;
  const photo = !thumb && !id && historyReferencePaths(first)[0];
  const failed = turn.status === "failed" || turn.status === "partial";
  const count = results.length + Object.keys(turn.failures).length;
  const slots = buildFinishedRunSlots(count, results, turn.failures) ?? results.map(item => ({ type: "result" as const, item }));
  const say = turn.status === "cancelled" ? "已停止绘制" : results.length > 0
    ? (failed ? "有几张没画好，先看看这些吧" : results.length === 2 ? "画好啦，给你两张，挑张喜欢的吧" : "画好啦，看看喜欢吗？")
    : "";
  return <article className="isc-turn">
    <div className="isc-user">
      {(thumb || id || first?.mode === "edit") && <span><Image size={14}/>{ref ? `改第 ${ref.number} 张` : id ? "原图不可用" : "修改图片"}</span>}
      <div className="isc-bubble">{thumb && <Thumb item={thumb}/>}
        {photo && <PhotoReference key={photo} path={photo}/>}<span>{turn.userText || turn.prompt}</span></div>
      {first && <small>{sizeLabel(first.size)} · {qualityLabel(first.quality)} · {count} 张</small>}
    </div>
    <div className="isc-answer">
      <span className="isc-avatar"><img src={logo} alt="画图助手"/></span>
      <div className="isc-response">
        {turn.agent && <ThinkCard turn={turn}/>}
        {running ? <Running turn={turn}/> : <>
          {say && <div className="isc-say">{say}</div>}
          {results.length > 0 && <ResultGrid suggestions={turn.agent?.suggestions} slots={slots} path={turn.rawPath}/>}
          {failed && <Failure message={turn.error || Object.values(turn.failures).join("\n") || "绘制失败"}
            path={turn.rawPath} onRetry={() => chat.retry(turn.id)}/>}
        </>}
      </div>
    </div>
  </article>;
}
