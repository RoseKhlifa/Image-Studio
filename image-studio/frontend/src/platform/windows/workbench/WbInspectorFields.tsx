import { batchProcessEnabledFor } from "../../../state/submitInput";
import { enterBatch, setBatchActive } from "./workbenchBatch";
import { useEffect, useState } from "react";
import { Dices, FolderOpen, Images, RefreshCw, X } from "lucide-react";
import {
  IMAGE_STYLE_OPTIONS,
  OUTPUT_FORMAT_OPTIONS,
  type BackgroundValue,
  type BatchProcessConfig,
  type EditSourceMode,
  type ImageStyleValue,
  type InputFidelityValue,
  type LoopGenerationConfig,
  type Mode,
  type ModerationValue,
  type OutputFormatValue,
  type QualityValue,
} from "../../../types/domain";
import { ChooseOutputDir, GetOutputDir, getHostCapabilities } from "../../../platform/runtime/host";
import type { StudioState } from "../../../state/studioStore.types";
import {
  MAX_LOOP_GENERATION_CONCURRENCY,
  MAX_LOOP_GENERATION_COUNT,
} from "../../../state/workspaceRuntime";
import {
  DEFAULT_GIF_FRAME_COUNT,
  DEFAULT_GIF_FRAME_DURATION_MS,
  MAX_GIF_FRAME_COUNT,
  MAX_GIF_FRAME_DURATION_MS,
  MIN_GIF_FRAME_COUNT,
  MIN_GIF_FRAME_DURATION_MS,
  normalizeGIFFrameCount,
  normalizeGIFFrameDurationMs,
} from "../../../../../../shared/kernel/requestModel.js";
import { INSPECTOR_TARGETS, useWorkbenchLayout } from "./workbenchLayout";
import { Fold, Seg, Stepper, Switch, type SegOption } from "./wbPrimitives";

type SetField = StudioState["setField"];

// ---------- quality ----------
// Tiers from fastest to best; model-specific values (dall-e's standard / hd)
// keep their own labels and go after these.
const QUALITY_TIER_ORDER: QualityValue[] = ["auto", "low", "medium", "high", "xhigh", "max"];
const QUALITY_TIER_LABELS: Partial<Record<QualityValue, string>> = {
  auto: "自动",
  low: "快速",
  medium: "标准",
  high: "精修",
  xhigh: "超高",
  max: "极高",
};

export function qualityTierLabel(value: string): string {
  return QUALITY_TIER_LABELS[value as QualityValue] ?? value;
}

export function orderedQualityOptions(
  options: Array<{ value: QualityValue; label: string }>,
): Array<SegOption<QualityValue>> {
  return [
    ...QUALITY_TIER_ORDER
      .filter((value) => options.some((item) => item.value === value))
      .map((value) => ({ value, label: qualityTierLabel(value) })),
    ...options
      .filter((item) => !QUALITY_TIER_ORDER.includes(item.value))
      .map((item) => ({ value: item.value, label: item.label })),
  ];
}

// ---------- output ----------
const FORMAT_LABELS: Record<OutputFormatValue, string> = {
  png: "PNG",
  jpeg: "JPEG",
  webp: "WebP",
  gif: "GIF",
  svg: "SVG",
};
const FORMAT_TIPS: Partial<Record<OutputFormatValue, string>> = {
  gif: "生成动画|需要 GPT Image 2.6",
  svg: "生成可编辑矢量|需要 GPT Image 2.6",
};
const BACKGROUND_SEG: Array<SegOption<BackgroundValue>> = [
  { value: "auto", label: "自动" },
  { value: "transparent", label: "透明", tip: "需要 PNG 或 WebP" },
  { value: "opaque", label: "不透明" },
];
const BACKGROUND_SHORT: Record<BackgroundValue, string> = {
  auto: "自动",
  transparent: "透明",
  opaque: "不透明",
};

export function WbOutputFold({
  outputFormat,
  background,
  outputCompression,
  frameCount,
  frameDurationMs,
  setField,
}: {
  outputFormat: OutputFormatValue;
  background: BackgroundValue;
  outputCompression: number;
  frameCount: number;
  frameDurationMs: number;
  setField: SetField;
}) {
  // GIF and SVG skip the raster background and compression fields.
  const raster = outputFormat !== "gif" && outputFormat !== "svg";
  const lossy = outputFormat === "jpeg" || outputFormat === "webp";
  const summary = outputFormat === "gif"
    ? `GIF · ${frameCount} 帧 · 每帧 ${frameDurationMs} ms`
    : [
      FORMAT_LABELS[outputFormat],
      raster ? `背景${BACKGROUND_SHORT[background]}` : null,
      lossy ? `压缩 ${outputCompression}` : null,
    ].filter(Boolean).join(" · ");

  return (
    <Fold id={INSPECTOR_TARGETS.output} title="输出" summary={summary}>
      <div className="wb-field">
        <span className="wb-lbl">格式</span>
        <Seg
          fill
          ariaLabel="输出格式"
          value={outputFormat}
          options={OUTPUT_FORMAT_OPTIONS.map((item) => ({
            value: item.value,
            label: FORMAT_LABELS[item.value],
            tip: FORMAT_TIPS[item.value],
          }))}
          onChange={(value) => setField("outputFormat", value)}
        />
      </div>

      {outputFormat === "gif" ? (
        <WbGifFields frameCount={frameCount} frameDurationMs={frameDurationMs} setField={setField} />
      ) : null}

      {raster ? (
        <>
          <div className="wb-field">
            <span className="wb-lbl">背景</span>
            <Seg
              fill
              ariaLabel="背景"
              value={background}
              options={BACKGROUND_SEG}
              onChange={(value) => setField("background", value)}
            />
          </div>
          <div className="wb-field">
            {lossy ? (
              <>
                <div className="wb-row">
                  <span className="wb-lbl">压缩质量</span>
                  <span className="wb-hint wb-num">{outputCompression}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={outputCompression}
                  aria-label="压缩质量"
                  onChange={(event) => setField("outputCompression", Number(event.target.value))}
                />
              </>
            ) : (
              <>
                <span className="wb-lbl">压缩质量</span>
                <span className="wb-hint">只对 JPEG 和 WebP 生效</span>
              </>
            )}
          </div>
        </>
      ) : null}
    </Fold>
  );
}

// Frame inputs keep a local draft so half-typed numbers aren't normalized away;
// the store only sees a value on blur or Enter.
function WbGifFields({
  frameCount,
  frameDurationMs,
  setField,
}: {
  frameCount: number;
  frameDurationMs: number;
  setField: SetField;
}) {
  const [countDraft, setCountDraft] = useState(String(frameCount));
  const [durationDraft, setDurationDraft] = useState(String(frameDurationMs));

  useEffect(() => setCountDraft(String(frameCount)), [frameCount]);
  useEffect(() => setDurationDraft(String(frameDurationMs)), [frameDurationMs]);

  function commitCount() {
    const value = normalizeGIFFrameCount(countDraft);
    setCountDraft(String(value));
    setField("frameCount", value);
  }

  function commitDuration() {
    const value = normalizeGIFFrameDurationMs(durationDraft);
    setDurationDraft(String(value));
    setField("frameDurationMs", value);
  }

  function reset() {
    setCountDraft(String(DEFAULT_GIF_FRAME_COUNT));
    setDurationDraft(String(DEFAULT_GIF_FRAME_DURATION_MS));
    setField("frameCount", DEFAULT_GIF_FRAME_COUNT);
    setField("frameDurationMs", DEFAULT_GIF_FRAME_DURATION_MS);
  }

  const seconds = Number((frameCount * frameDurationMs / 1000).toFixed(2));

  return (
    <div className="wb-field">
      <div className="wb-row">
        <span className="wb-lbl">动画</span>
        <button type="button" className="wb-link" onClick={reset}>恢复默认</button>
      </div>
      <div className="wb-insp-duo">
        <label className="wb-field">
          <span className="wb-hint">帧数 {MIN_GIF_FRAME_COUNT}–{MAX_GIF_FRAME_COUNT}</span>
          <input
            className="wb-input wb-num"
            type="number"
            aria-label="GIF 动画帧数"
            min={MIN_GIF_FRAME_COUNT}
            max={MAX_GIF_FRAME_COUNT}
            step={1}
            value={countDraft}
            onChange={(event) => setCountDraft(event.target.value)}
            onBlur={commitCount}
            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
          />
        </label>
        <label className="wb-field">
          <span className="wb-hint">每帧 {MIN_GIF_FRAME_DURATION_MS}–{MAX_GIF_FRAME_DURATION_MS} ms</span>
          <input
            className="wb-input wb-num"
            type="number"
            aria-label="GIF 每帧时长（毫秒）"
            min={MIN_GIF_FRAME_DURATION_MS}
            max={MAX_GIF_FRAME_DURATION_MS}
            step={10}
            value={durationDraft}
            onChange={(event) => setDurationDraft(event.target.value)}
            onBlur={commitDuration}
            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
          />
        </label>
      </div>
      <span className="wb-hint">单次循环 {seconds} 秒，在提示词里描述动作和循环方式。</span>
    </div>
  );
}

// ---------- advanced ----------
const MODERATION_SEG: Array<SegOption<ModerationValue>> = [
  { value: "auto", label: "自动", tip: "官方默认审核强度" },
  { value: "low", label: "宽松", tip: "low|仅 GPT 图像模型支持" },
];
const INPUT_FIDELITY_SEG: Array<SegOption<InputFidelityValue>> = [
  { value: "auto", label: "默认" },
  { value: "low", label: "低保真" },
  { value: "high", label: "高保真" },
];
const PARTIAL_IMAGES_SEG: Array<SegOption<number>> = [
  { value: 0, label: "关" },
  { value: 1, label: "1" },
  { value: 2, label: "2" },
  { value: 3, label: "3" },
];

export function WbAdvancedFold({
  mode,
  outputFormat,
  negativePrompt,
  seed,
  moderation,
  inputFidelity,
  imageStyle,
  partialImages,
  userIdentifier,
  setField,
}: {
  mode: Mode;
  outputFormat: OutputFormatValue;
  negativePrompt: string;
  seed: number;
  moderation: ModerationValue;
  inputFidelity: InputFidelityValue;
  imageStyle: ImageStyleValue;
  partialImages: number;
  userIdentifier: string;
  setField: SetField;
}) {
  const streamable = outputFormat !== "gif" && outputFormat !== "svg";
  const summary = [
    seed > 0 ? `Seed ${seed}` : "Seed 随机",
    `审核${moderation === "low" ? "宽松" : "自动"}`,
    negativePrompt.trim() ? "有负向词" : null,
  ].filter(Boolean).join(" · ");

  return (
    <Fold id={INSPECTOR_TARGETS.advanced} title="高级" summary={summary}>
      <div className="wb-field">
        <span className="wb-lbl">负向提示词</span>
        <textarea
          className="wb-textarea"
          rows={2}
          value={negativePrompt}
          placeholder="不想出现的东西，例如：文字、水印、多余的手指"
          onChange={(event) => setField("negativePrompt", event.target.value)}
        />
      </div>

      <div className="wb-field">
        <span className="wb-lbl">Seed</span>
        <div className="wb-insp-path">
          <input
            className="wb-input wb-num wb-grow"
            type="number"
            min={0}
            aria-label="Seed"
            placeholder="留空为随机"
            value={seed || ""}
            onChange={(event) => setField("seed", Number(event.target.value) || 0)}
          />
          <button
            type="button"
            className="wb-icon-btn is-sm"
            aria-label="随机 Seed"
            data-tip="随机一个 Seed"
            onClick={() => setField("seed", Math.floor(Math.random() * 2_000_000_000))}
          >
            <Dices className="wb-sm" />
          </button>
          <button
            type="button"
            className="wb-icon-btn is-sm"
            aria-label="清空 Seed"
            data-tip="清空 Seed|回到随机"
            disabled={seed <= 0}
            onClick={() => setField("seed", 0)}
          >
            <X className="wb-sm" />
          </button>
        </div>
      </div>

      <div className="wb-field">
        <span className="wb-lbl">内容审核</span>
        <Seg
          fill
          ariaLabel="内容审核"
          value={moderation}
          options={MODERATION_SEG}
          onChange={(value) => setField("moderation", value)}
        />
      </div>

      {mode === "edit" ? (
        <div className="wb-field">
          <span className="wb-lbl">输入保真</span>
          <Seg
            fill
            ariaLabel="输入保真"
            value={inputFidelity}
            options={INPUT_FIDELITY_SEG}
            onChange={(value) => setField("inputFidelity", value)}
          />
          <span className="wb-hint">GPT Image 2.x 会自动高保真并忽略此项。</span>
        </div>
      ) : null}

      <div className="wb-field">
        <span className="wb-lbl">图像风格</span>
        <Seg
          fill
          ariaLabel="图像风格"
          value={imageStyle}
          options={IMAGE_STYLE_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
          onChange={(value) => setField("imageStyle", value)}
        />
        <span className="wb-hint">只有 dall-e-3 文生图支持。</span>
      </div>

      {streamable ? (
        <div className="wb-field">
          <span className="wb-lbl">流式预览帧</span>
          <Seg
            fill
            ariaLabel="流式预览帧"
            value={partialImages}
            options={PARTIAL_IMAGES_SEG}
            onChange={(value) => setField("partialImages", value)}
          />
        </div>
      ) : null}

      <div className="wb-field">
        <span className="wb-lbl">用户标识</span>
        <input
          className="wb-input wb-num"
          type="text"
          maxLength={64}
          aria-label="用户标识"
          placeholder="稳定用户标识，建议用哈希值"
          value={userIdentifier}
          onChange={(event) => setField("userIdentifier", event.target.value)}
        />
      </div>
    </Fold>
  );
}

// ---------- loop generation ----------
export function WbLoopFold({
  loop,
  setField,
  pushToast,
}: {
  loop: LoopGenerationConfig;
  setField: SetField;
  pushToast: StudioState["pushToast"];
}) {
  const [currentOutputDir, setCurrentOutputDir] = useState("");
  const nativePicker = getHostCapabilities().nativeOutputDirectoryPicker;

  // The default output folder is the fallback for "自动另存为".
  useEffect(() => {
    let alive = true;
    GetOutputDir().then((dir) => {
      if (alive) setCurrentOutputDir(dir);
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  function patch(next: Partial<LoopGenerationConfig>) {
    setField("loopGeneration", { ...loop, ...next });
  }

  async function chooseDirectory() {
    try {
      const chosen = await ChooseOutputDir();
      if (!chosen) return;
      patch({ autoSave: true, autoSaveDir: chosen });
      pushToast(`已选择自动另存为目录:${chosen}`, "success");
    } catch (error: any) {
      pushToast(`选择目录失败:${error?.message ?? error}`, "error", 6000);
    }
  }

  const missingDir = loop.autoSave && !loop.autoSaveDir.trim();

  return (
    <Fold
      id={INSPECTOR_TARGETS.loop}
      title="循环出图"
      summary={loop.enabled ? `${loop.totalCount} 张 · 并发 ${loop.concurrency}` : "关闭"}
    >
      <div className="wb-row">
        <span className="wb-lbl">持续补位生成</span>
        <Switch checked={loop.enabled} onChange={(next) => patch({ enabled: next })} label="循环出图" />
      </div>

      {loop.enabled ? (
        <>
          <div className="wb-row">
            <span className="wb-lbl">总张数</span>
            <Stepper
              value={loop.totalCount}
              min={1}
              max={MAX_LOOP_GENERATION_COUNT}
              label="总张数"
              onChange={(value) => patch({ totalCount: value })}
            />
          </div>
          <div className="wb-row">
            <span className="wb-lbl">并发</span>
            <Stepper
              value={loop.concurrency}
              min={1}
              max={MAX_LOOP_GENERATION_CONCURRENCY}
              label="并发"
              onChange={(value) => patch({ concurrency: value })}
            />
          </div>
        </>
      ) : null}

      <div className="wb-row">
        <span className="wb-lbl">自动另存为</span>
        <Switch
          checked={loop.autoSave}
          label="自动另存为"
          onChange={(next) => patch({
            autoSave: next,
            autoSaveDir: next && !loop.autoSaveDir.trim() ? currentOutputDir : loop.autoSaveDir,
          })}
        />
      </div>

      {loop.autoSave ? (
        <div className="wb-field">
          <div className="wb-insp-path">
            <input
              className="wb-input wb-grow"
              aria-label="自动另存为目录"
              value={loop.autoSaveDir}
              placeholder={currentOutputDir || "输入或选择另存为目录"}
              onChange={(event) => patch({ autoSaveDir: event.target.value })}
            />
            {nativePicker ? (
              <button
                type="button"
                className="wb-icon-btn is-sm"
                aria-label="选择另存为目录"
                data-tip="选择另存为目录"
                onClick={() => void chooseDirectory()}
              >
                <FolderOpen className="wb-sm" />
              </button>
            ) : null}
          </div>
          <div className="wb-row">
            <span className={missingDir ? "wb-hint wb-insp-warn" : "wb-hint"}>
              {missingDir ? "还没选目录" : "每张图完成后额外复制一份"}
            </span>
            <button
              type="button"
              className="wb-link"
              disabled={!currentOutputDir}
              onClick={() => patch({ autoSaveDir: currentOutputDir })}
            >
              用当前输出目录
            </button>
          </div>
        </div>
      ) : null}

      <div className="wb-row">
        <span className="wb-lbl">实时预览</span>
        <Switch checked={loop.livePreview} onChange={(next) => patch({ livePreview: next })} label="实时预览" />
      </div>
      <span className="wb-hint">关掉实时预览能明显降低内存占用。</span>
    </Fold>
  );
}

// ---------- batch process ----------
const BATCH_OUTPUT_SEG: Array<SegOption<BatchProcessConfig["outputMode"]>> = [
  { value: "source_dir", label: "原图所在文件夹" },
  { value: "custom_dir", label: "自定义文件夹" },
];

export function WbBatchFold({
  mode, batch, resolutions, editSourceMode, setField, refreshInputDir, chooseOutputDir,
}: {
  mode: Mode;
  batch: BatchProcessConfig;
  resolutions: { value: Exclude<BatchProcessConfig["autoAspectResolution"], "">; label: string }[];
  editSourceMode: EditSourceMode;
  setField: SetField;
  refreshInputDir: () => void;
  chooseOutputDir: () => void;
}) {
  const { revealInspector } = useWorkbenchLayout();
  const batchMode = batchProcessEnabledFor({ mode, editSourceMode, batchProcess: batch });
  const generate = mode === "generate";
  const count = batch.discoveredSources.length;
  const autoAspect = batch.autoAspectResolution !== "";

  function patch(next: Partial<BatchProcessConfig>) {
    setField("batchProcess", { ...batch, ...next });
  }

  return (
    <Fold
      key={mode}
      id={INSPECTOR_TARGETS.batch}
      title="批处理"
      defaultOpen={batchMode}
      summary={generate ? "图生图可用" : batchMode ? `${count} 张 · 并发 ${batch.concurrency}` : "关闭"}
    >
      {batchMode ? (
        <div className="wb-row">
          <span className="wb-lbl">已选 {count} 张图片</span>
          <button type="button" className="wb-link" onClick={() => setBatchActive(false)}>退出批处理</button>
        </div>
      ) : (
        <span className="wb-hint">批处理需要源图，每张图用同一套提示词和参数各改一次。</span>
      )}
      <div className="wb-insp-acts">
        <button type="button" className="wb-btn is-sm" onClick={() => void enterBatch("folder", revealInspector)}>
          <FolderOpen className="wb-sm" />{generate ? "切到图生图并选择文件夹" : "选择文件夹"}
        </button>
        <button type="button" className="wb-btn is-sm" onClick={() => void enterBatch("files", revealInspector)}>
          <Images className="wb-sm" />{generate ? "切到图生图并选择图片" : batchMode ? "添加图片" : "选择多张图片"}
        </button>
        {!generate && !batchMode && count > 0 && (
          <button type="button" className="wb-link" onClick={() => void enterBatch("resume", revealInspector)}>继续上次的 {count} 张</button>
        )}
        {batchMode && (
          <button
            type="button"
            className="wb-icon-btn is-sm"
            aria-label="重新扫描文件夹"
            data-tip="重新扫描文件夹|只看当前目录，不含子目录"
            disabled={!batch.inputDir.trim()}
            onClick={refreshInputDir}
          >
            <RefreshCw className="wb-sm" />
          </button>
        )}
      </div>
      {batchMode && (
        <>
          {batch.inputDir.trim() ? (
            <span className="wb-hint wb-insp-ell" data-tip={batch.inputDir}>{batch.inputDir}</span>
          ) : null}

          <div className="wb-field">
            <span className="wb-lbl">输出位置</span>
            <Seg
              fill
              size="sm"
              ariaLabel="输出位置"
              value={batch.outputMode}
              options={BATCH_OUTPUT_SEG}
              onChange={(value) => patch({ outputMode: value })}
            />
            {batch.outputMode === "custom_dir" ? (
              <div className="wb-insp-path">
                <input
                  className="wb-input wb-grow"
                  aria-label="批处理输出文件夹"
                  value={batch.outputDir}
                  placeholder="选择一个输出文件夹"
                  onChange={(event) => patch({ outputDir: event.target.value })}
                />
                <button
                  type="button"
                  className="wb-icon-btn is-sm"
                  aria-label="选择输出文件夹"
                  data-tip="选择输出文件夹"
                  onClick={chooseOutputDir}
                >
                  <FolderOpen className="wb-sm" />
                </button>
              </div>
            ) : null}
          </div>

          <div className="wb-row">
            <span className="wb-lbl">并发</span>
            <Stepper
              value={batch.concurrency}
              min={1}
              max={9}
              label="批处理并发"
              onChange={(value) => patch({ concurrency: value })}
            />
          </div>

          <div className="wb-row">
            <span className="wb-lbl">失败自动重试</span>
            <Switch
              checked={batch.retryOnFailure}
              label="失败自动重试"
              onChange={(next) => patch({ retryOnFailure: next })}
            />
          </div>

          <div className="wb-field">
            <span className="wb-lbl">文件名前缀</span>
            <input
              className="wb-input"
              aria-label="文件名前缀"
              value={batch.fileNamePrefix}
              placeholder="processed-"
              onChange={(event) => patch({ fileNamePrefix: event.target.value })}
            />
            <span className="wb-hint">留空不加前缀，同名自动追加 -2、-3。不能包含 {"\\ / : * ? \" < > |"}。</span>
          </div>

          <div className="wb-field">
            <span className="wb-lbl">尺寸策略</span>
            <Seg
              fill
              size="sm"
              ariaLabel="批处理尺寸策略"
              value={autoAspect ? "auto" : "keep"}
              options={[
                { value: "keep", label: "沿用上面的比例" },
                { value: "auto", label: "按源图比例" },
              ]}
              onChange={(value) => patch({ autoAspectResolution: value === "auto" ? (batch.autoAspectResolution || "1k") : "" })}
            />
            {autoAspect ? (
              <Seg
                fill
                size="sm"
                ariaLabel="批处理统一分辨率"
                value={resolutions.find((item) => item.value === batch.autoAspectResolution)?.value ?? resolutions[0]?.value}
                options={resolutions}
                onChange={(value) => patch({ autoAspectResolution: value })}
              />
            ) : null}
          </div>
        </>
      )}
    </Fold>
  );
}
