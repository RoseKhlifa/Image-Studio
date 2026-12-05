import { useEffect, useRef, useState } from "react";
import type React from "react";
import { ArrowLeft, TriangleAlert } from "lucide-react";
import type { BatchResultGridProps } from "../../../components/canvas/BatchResultGrid";
import { useImageDragOut } from "../../../components/canvas/useImageDragOut";
import { parseSizeValue } from "../../../components/panel/sizeCapabilities";
import { historyPreviewSrc, isGIFImage, useBlobURL } from "../../../lib/images";
import { describeUpstreamError } from "../../../lib/upstreamErrors";
import { runGridColumns, type BatchGridSlot } from "../../../state/runGridSlots";
import { useStudioFields } from "../../../state/useStudioFields";
import type { HistoryItem, SizeValue, SourceImage } from "../../../types/domain";
import { cx } from "./wbPrimitives";
import "./wb-run.css";

// 画布上的「正在出图」层。等待中的格子画一张目标比例的空框:一道流光沿着边框
// 转圈,框里是缓慢漂移的色块加一道光扫;收到首帧就换成预览图(流光继续转,直到
// 出图完成),完成后换成成品。跑完之后同一个组件显示本批结果(失败的格子留在原位)。
//
// 它顶替 CanvasStage 里的 BatchResultGrid,拿到的 props 完全一样;多选相关的
// 几个 prop 只有旧版的保存弹窗会用,工作台这边不需要。
export function WbRunStage({
  items,
  slots,
  currentId,
  onSelect,
  onClose,
  showClose = true,
  livePreview = false,
}: BatchResultGridProps) {
  const { runningJobs, jobsTotal, size, sources } = useStudioFields([
    "runningJobs", "jobsTotal", "size", "sources",
  ]);
  const gridSlots: BatchGridSlot[] = slots
    ?? items.map((item) => ({ type: "result", item }) satisfies BatchGridSlot);
  const failedCount = gridSlots.reduce((sum, slot) => sum + (slot.type === "failed" ? 1 : 0), 0);
  const okCount = items.length;
  const totalCount = Math.max(jobsTotal, gridSlots.length, okCount + failedCount + runningJobs.length);
  const columns = runGridColumns(gridSlots.length);
  const scroll = gridSlots.length > 9;
  const solo = gridSlots.length === 1;
  const targetRatio = requestedFrameRatio(size, sources);

  return (
    <div className="wb-run">
      <div className="wb-run-head">
        {livePreview ? (
          <>
            <span className="wb-run-pill">
              <span className="wb-run-live" aria-hidden="true" />
              <span>{runStatusText({ running: runningJobs.length, ok: okCount, failed: failedCount, total: totalCount })}</span>
            </span>
            <WbRunClock />
          </>
        ) : (
          <span className="wb-run-title">
            本批结果 · <span className="wb-num">{okCount}</span> 张
            {failedCount > 0 ? <span className="wb-run-fail-tag">失败 {failedCount}</span> : null}
          </span>
        )}
        <span className="wb-grow" />
        {showClose ? (
          <button type="button" className="wb-btn is-sm" data-tip="返回当前图|回到单张画布" onClick={onClose}>
            <ArrowLeft className="wb-sm" />
            <span className="wb-t">返回当前图</span>
          </button>
        ) : null}
      </div>
      <div
        className={cx("wb-run-body", solo && "is-solo", !solo && "is-grid", scroll && "is-scroll")}
        style={solo ? undefined : { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {gridSlots.map((slot, index) => (
          <WbRunTile
            key={slot.type === "pending" || slot.type === "failed" ? slot.id : slot.item.id}
            slot={slot}
            index={index}
            solo={solo}
            live={livePreview}
            targetRatio={targetRatio}
            current={slot.type === "result" && slot.item.id === currentId}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
}

function WbRunTile({
  slot,
  index,
  solo,
  live,
  targetRatio,
  current,
  onSelect,
}: {
  slot: BatchGridSlot;
  index: number;
  solo: boolean;
  live: boolean;
  targetRatio: number;
  current: boolean;
  onSelect: (item: HistoryItem) => void | Promise<void>;
}) {
  const item = slot.type === "pending" || slot.type === "failed" ? null : slot.item;
  // 出完的格子本身就能把原图拖出去，和历史缩略图一样，不再另挂手柄。
  const dragOut = useImageDragOut(slot.type === "result" ? slot.item : null);
  // 每个格子按自己那张图的比例画;还没有图就用这次请求的目标比例。
  const ratio = item?.previewWidth && item?.previewHeight
    ? clampFrameRatio(item.previewWidth / item.previewHeight)
    : targetRatio;
  // 相邻格子的动画相位错开,不然九个格子会一起呼吸。
  const style = { "--wb-ar": String(ratio), "--wb-i": index % 6 } as React.CSSProperties;

  if (slot.type === "pending") {
    return (
      <span className="wb-run-cell" style={style}>
        <span className="wb-run-tile is-wait" aria-label={`第 ${index + 1} 张等待出图`}>
          <span className="wb-run-ring" aria-hidden="true" />
          <WbRunCanvasPlaceholder />
          {solo ? null : <span className="wb-run-idx wb-num">{index + 1}</span>}
          <span className="wb-run-state">{solo ? "正在生成第一张" : "等待"}</span>
        </span>
      </span>
    );
  }

  if (slot.type === "failed") {
    // A recognized upstream error shows its cause and what to do; hovering
    // still shows the raw text.
    const info = describeUpstreamError(slot.message);
    return (
      <span className="wb-run-cell" style={style}>
        <span
          className="wb-run-tile is-failed"
          aria-label={`第 ${index + 1} 张生成失败${info ? `：${info.title}` : ""}`}
          data-tip={slot.message}
          data-tip-long=""
          data-tip-sub={info ? "上游原始报错" : "生成失败"}
        >
          {solo ? null : <span className="wb-run-idx wb-num">{index + 1}</span>}
          <span className="wb-run-fail">
            <TriangleAlert />
            <b>{info ? info.title : "生成失败"}</b>
            <span className="wb-run-fail-msg">{info ? info.hint : slot.message}</span>
          </span>
        </span>
      </span>
    );
  }

  const preview = slot.type === "preview";
  return (
    <span className="wb-run-cell" style={style}>
      <span className={cx("wb-run-tile", preview ? "is-live" : "is-done", current && "is-cur")}>
        {preview ? <span className="wb-run-ring" aria-hidden="true" /> : null}
        {preview ? (
          <WbRunImage item={slot.item} index={index} />
        ) : (
          <button
            type="button"
            className="wb-run-hit"
            aria-current={current ? "true" : undefined}
            data-tip={slot.item.prompt || "这张图"}
            data-tip-long=""
            data-tip-sub={`${live ? "点一下换到这张" : "点一下放到画布上"}${dragOut ? "，按住拖动可拖到文件夹或其他软件" : ""}`}
            onClick={() => void onSelect(slot.item)}
            {...dragOut?.props}
          >
            <WbRunImage item={slot.item} index={index} />
          </button>
        )}
        {solo ? null : <span className="wb-run-idx wb-num">{index + 1}</span>}
        {preview ? (
          <span className="wb-run-meta">预览中</span>
        ) : slot.item.elapsedSec ? (
          <span className="wb-run-meta wb-num">{slot.item.elapsedSec}s</span>
        ) : null}
      </span>
    </span>
  );
}

// 预览帧一直在刷新:同一个 <img> 只换 src,浏览器解码完才换画面,所以不会闪;
// 淡入动画挂在元素上,只在它第一次出现时跑一遍。
function WbRunImage({ item, index }: { item: HistoryItem; index: number }) {
  const previewURL = useBlobURL(
    isGIFImage(item) ? item.imageBlob : item.imageBlob ?? item.previewBlob ?? null,
    item.imageB64 ?? null,
  );
  const src = historyPreviewSrc(item, previewURL, true);
  if (!src) return <span className="wb-run-img-ph" aria-hidden="true" />;
  return (
    <img
      className="wb-run-img"
      src={src}
      alt={item.prompt || `第 ${index + 1} 张`}
      loading="eager"
      decoding="async"
      draggable={false}
    />
  );
}

// 占位层:两片 accent 色块 + 一片中性色块缓慢漂移,一道光扫每几秒过一次,
// 再加一层很淡的点阵。全部只动 transform / opacity,格子一有图就整层不渲染。
function WbRunCanvasPlaceholder() {
  return (
    <span className="wb-run-ph" aria-hidden="true">
      <span className="wb-run-ph-f is-1" />
      <span className="wb-run-ph-f is-2" />
      <span className="wb-run-ph-f is-3" />
      <span className="wb-run-ph-dots" />
      <span className="wb-run-ph-sweep" />
    </span>
  );
}

// 单独一个组件,每 250ms 只重画这一行字。
function WbRunClock() {
  const startedAt = useRef(Date.now());
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed((Date.now() - startedAt.current) / 1000), 250);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="wb-run-time wb-num">{elapsed.toFixed(1)}s</span>;
}

function runStatusText(input: { running: number; ok: number; failed: number; total: number }): string {
  const failed = input.failed > 0 ? ` · 失败 ${input.failed}` : "";
  const total = Math.max(1, input.total);
  if (total <= 1) return `生成中 · ${input.ok}/${total}${failed}`;
  if (input.running > 1) return `并发 ${input.running} 路 · 完成 ${input.ok}${failed} / ${total}`;
  return `生成中 · 完成 ${input.ok}${failed} / ${total}`;
}

// 空框按这次请求的尺寸画:size 是「宽x高」就用它,auto 跟第一张参考图,
// 都没有就按正方形。太扁太窄的比例夹一下,框才不会贴满整条画布。
function requestedFrameRatio(size: SizeValue, sources: SourceImage[]): number {
  const parsed = parseSizeValue(size);
  if (parsed) return clampFrameRatio(parsed.width / parsed.height);
  const source = sources[0];
  if (source?.previewWidth && source?.previewHeight) {
    return clampFrameRatio(source.previewWidth / source.previewHeight);
  }
  return 1;
}

function clampFrameRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  return Math.min(2.6, Math.max(0.38, ratio));
}

// 画布上已经有图、同时还有流式预览在刷新时,右上角的小角标。
export function WbStreamBadge() {
  return (
    <span className="wb-stream-badge" data-tip="流式预览|上游在推送中间帧">
      <span className="wb-run-live" aria-hidden="true" />
      流式预览
    </span>
  );
}
