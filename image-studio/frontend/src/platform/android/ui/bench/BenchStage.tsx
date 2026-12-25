import { useEffect, useMemo, useState } from "react";
import { Columns2, ImagePlus, Maximize2, Minimize2, Sparkles, Square } from "lucide-react";
import { qualityLabel, sizeLabel } from "../../../../components/history/historyLabels";
import { historyFullSrc, historyPreviewSrc, sortHistoryItemsByCreatedAtAsc, useBlobURL } from "../../../../lib/images";
import { latestStreamPreview, streamPreviewItemsFromPreviews } from "../../../../state/studioStore.streamPreview";
import { useStudioFields } from "../../../../state/useStudioFields";
import type { HistoryItem } from "../../../../types/domain";
import { AndroidCanvasStage } from "../../canvas/AndroidCanvasStage";
import { useChat } from "../contracts";
import { useParameters } from "../params/useParameters";

function BatchThumb({ item }: { item: HistoryItem }) {
  const url = useBlobURL(item.previewBlob ?? item.imageBlob ?? null, item.imageB64 ?? null);
  const src = historyPreviewSrc(item, url) || historyFullSrc(item, url);
  return src ? <img src={src} alt="" /> : null;
}

function RunningPreviewImage({ item }: { item: HistoryItem }) {
  const url = useBlobURL(item.previewBlob ?? item.imageBlob ?? null, item.imageB64 ?? null);
  const src = historyPreviewSrc(item, url) || historyFullSrc(item, url);
  return src ? <img src={src} alt="" /> : null;
}

type Props = {
  onImport: () => void;
  onFocusPrompt: () => void;
};

export function BenchStage({ onImport, onFocusPrompt }: Props) {
  const { chat } = useChat();
  const params = useParameters();
  const {
    currentImage,
    sources,
    compareB,
    setCompareB,
    compareSourceOnCanvas,
    fullscreen,
    toggleFullscreen,
    viewZoom,
    isRunning,
    runningJobs,
    jobsTotal,
    jobsCompleted,
    lastLogLine,
    recentDurations,
    progress,
    streamPreviews,
    activeWorkspaceId,
    mode,
    prompt,
    size,
    quality,
    outputFormat,
    batchResults,
    selectBatchResult,
    setField,
  } = useStudioFields([
    "currentImage",
    "sources",
    "compareB",
    "setCompareB",
    "compareSourceOnCanvas",
    "fullscreen",
    "toggleFullscreen",
    "viewZoom",
    "isRunning",
    "runningJobs",
    "jobsTotal",
    "jobsCompleted",
    "lastLogLine",
    "recentDurations",
    "progress",
    "streamPreviews",
    "activeWorkspaceId",
    "mode",
    "prompt",
    "size",
    "quality",
    "outputFormat",
    "batchResults",
    "selectBatchResult",
    "setField",
  ]);

  const running = chat.running.has(chat.current) || isRunning;
  const lastTurn = chat.turns[chat.turns.length - 1];
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const activePreviews = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(streamPreviews).filter(([, p]) => runningJobs.includes(p.jobId)),
      ),
    [streamPreviews, runningJobs],
  );
  const latestPreview = latestStreamPreview(activePreviews);
  const previewItems = useMemo(
    () =>
      running
        ? streamPreviewItemsFromPreviews(activePreviews, {
            workspaceId: activeWorkspaceId,
            mode,
            prompt: lastTurn?.prompt ?? prompt,
            size,
            quality,
            outputFormat,
            currentImage: null,
          })
        : [],
    [running, activePreviews, activeWorkspaceId, mode, lastTurn?.prompt, prompt, size, quality, outputFormat],
  );
  const previewItem = previewItems[0] ?? (lastTurn?.status === "running" ? lastTurn.results[0] : undefined);

  const elapsed = running
    ? Math.max(
        0,
        Math.floor(Math.max(lastTurn?.status === "running" ? (now - lastTurn.at) / 1000 : 0, progress?.elapsed ?? 0)),
      )
    : 0;
  const avgDuration = recentDurations.length
    ? recentDurations.reduce((sum, v) => sum + v, 0) / recentDurations.length
    : 0;
  const remaining = avgDuration > 0 ? Math.round(avgDuration - elapsed) : 0;
  const frame = latestPreview?.partialImageIndex ?? -1;
  const pct =
    jobsTotal > 1
      ? Math.round((jobsCompleted / jobsTotal) * 100)
      : remaining > 0
        ? Math.min(96, Math.round((elapsed / (elapsed + remaining)) * 100))
        : elapsed > 0
          ? Math.min(82, elapsed * 4)
          : 6;

  // Multi-image picker: prefer batchResults when > 1, else last finished turn's results when > 1.
  const multiItems = useMemo(() => {
    if (running) return [];
    const orderedBatch = sortHistoryItemsByCreatedAtAsc(batchResults);
    if (orderedBatch.length > 1) return orderedBatch;
    if (lastTurn && lastTurn.status !== "running" && lastTurn.results.length > 1) {
      return lastTurn.results;
    }
    return [];
  }, [running, batchResults, lastTurn]);

  const hasImage = !!currentImage;
  const canCompare = !!compareB || (hasImage && sources.length > 0);
  const tagSize = currentImage
    ? currentImage.size && currentImage.size !== "auto"
      ? sizeLabel(currentImage.size)
      : params.sizeLabel
    : "";
  const tagQuality = currentImage ? qualityLabel(currentImage.quality || params.quality) : "";
  const tagMode = currentImage ? (currentImage.mode === "edit" || sources.length > 0 ? "图生图" : "文生图") : "";

  function toggleCompare() {
    if (compareB) {
      setCompareB(null);
    } else if (sources.length > 0) {
      void compareSourceOnCanvas(0);
    }
  }

  return (
    <div className="isc-bench-stage" data-empty={!hasImage && !running}>
      <AndroidCanvasStage />

      {hasImage && !running && (
        <div className="isc-bench-tags">
          {tagSize && <span>{tagSize}</span>}
          {tagQuality && <span>{tagQuality}</span>}
          {tagMode && <span>{tagMode}</span>}
        </div>
      )}

      {(hasImage || fullscreen) && !running && (
        <div className="isc-bench-stage-right">
          <button
            type="button"
            className="isc-bench-sbtn"
            aria-label={compareB ? "退出对比" : "对比原图"}
            aria-pressed={!!compareB}
            disabled={!canCompare}
            onClick={toggleCompare}
          >
            <Columns2 size={16} />
          </button>
          <button
            type="button"
            className="isc-bench-sbtn"
            aria-label={fullscreen ? "退出全屏" : "全屏"}
            aria-pressed={fullscreen}
            onClick={() => void toggleFullscreen()}
          >
            {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      )}

      {multiItems.length > 1 && !compareB && (
        <div className="isc-bench-batch-strip" aria-label="本次结果">
          {multiItems.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className="isc-bench-batch-item"
              aria-label={`选择第 ${idx + 1} 张`}
              aria-pressed={currentImage?.id === item.id}
              onClick={() => {
                setField("resultGridOpen", false);
                void selectBatchResult(item);
              }}
            >
              <BatchThumb item={item} />
            </button>
          ))}
        </div>
      )}

      {hasImage && !compareB && !running && (
        <button
          type="button"
          className="isc-bench-zoom"
          aria-label="重置缩放"
          onClick={() => (window as any).__androidCanvasResetView?.()}
        >
          {Math.round((viewZoom || 1) * 100)}%
        </button>
      )}

      {!hasImage && !running && (
        <div className="isc-bench-empty">
          <div className="isc-bench-empty-icon" aria-hidden="true">
            <ImagePlus size={22} />
          </div>
          <p>导入一张图片开始精修，或直接写提示词生成</p>
          <div className="isc-bench-empty-actions">
            <button type="button" className="isc-btn" data-tone="solid" data-size="sm" onClick={onImport}>
              <ImagePlus size={16} />
              导入图片
            </button>
            <button type="button" className="isc-btn" data-tone="line" data-size="sm" onClick={onFocusPrompt}>
              <Sparkles size={16} />
              直接写提示词生成
            </button>
          </div>
        </div>
      )}

      {running && (
        <div className="isc-bench-running" data-preview={!!previewItem} role="status">
          {previewItem ? (
            <>
              <RunningPreviewImage item={previewItem} />
              <div className="isc-bench-running-veil" aria-hidden="true" />
            </>
          ) : (
            <div className="isc-bench-running-center">
              <span className="isc-spinner" />
              <span>画面生成中…</span>
            </div>
          )}
          <div className="isc-bench-running-info">
            <div>
              <b>
                {/重试/.test(lastLogLine) ? "正在重试" : runningJobs.length ? "正在画" : "等待中"}
                {frame >= 0 && ` · 预览第 ${frame + 1} 帧`}
                {jobsTotal > 1 && ` · ${jobsCompleted}/${jobsTotal}`}
              </b>
              <span>
                已经 {elapsed} 秒{remaining > 0 && `，大约还要 ${remaining} 秒`}
              </span>
            </div>
            <button type="button" className="isc-bench-stop" onClick={() => void chat.cancel()}>
              <Square size={11} strokeWidth={2.2} />
              不画了
            </button>
          </div>
          <div className="isc-bench-running-bar">
            <i style={{ transform: `scaleX(${pct / 100})` }} />
          </div>
        </div>
      )}
    </div>
  );
}
