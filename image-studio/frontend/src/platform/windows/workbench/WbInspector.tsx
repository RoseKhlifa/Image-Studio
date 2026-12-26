import { batchProcessEnabledFor } from "../../../state/submitInput";
import type { CSSProperties } from "react";
import { STYLE_CHIPS } from "../../../components/panel/panelOptions";
import { RESOLUTION_PRESETS, formatSizeValue, type ResolutionPreset } from "../../../components/panel/sizeCapabilities";
import { COMPOSE_MODEL_FIELDS, buildComposeModel } from "../../../components/panel/useComposeModel";
import type { StudioState } from "../../../state/studioStore.types";
import { useStudioFields } from "../../../state/useStudioFields";
import { WbAdvancedFold, WbBatchFold, WbLoopFold, WbOutputFold, orderedQualityOptions } from "./WbInspectorFields";
import { WbPresets } from "./WbPresets";
import { Seg, Stepper, cx } from "./wbPrimitives";
import { INSPECTOR_TARGETS } from "./workbenchLayout";
import "./wb-inspector.css";

// Store fields the panel needs on top of the compose model.
const EXTRA_FIELDS = [
  "batchCount", "refreshBatchInputDir",
  "openCustomAspectRatioModal", "openCustomSizeModal", "pushToast",
] as const satisfies ReadonlyArray<keyof StudioState>;

type ComposeField = Exclude<(typeof COMPOSE_MODEL_FIELDS)[number], "prompt">;

// The prompt is left out on purpose: the inspector never shows it (it only
// feeds optimizeReady, which lives in the composer), so typing doesn't
// re-render the whole pane.
const INSPECTOR_FIELDS: ReadonlyArray<ComposeField | (typeof EXTRA_FIELDS)[number]> = [
  ...COMPOSE_MODEL_FIELDS.filter((key): key is ComposeField => key !== "prompt"),
  ...EXTRA_FIELDS,
];

// formatSizeValue gives "2048×1152"; the workbench spaces it out, and shows
// nothing at all when the upstream picks the size.
function spacedSize(label: string | null): string {
  return label && label !== "Auto" ? label.replace("×", " × ") : "";
}

export function WbInspector() {
  const state = useStudioFields(INSPECTOR_FIELDS);
  const {
    mode, styleTag, imageModelID, batchCount, editSourceMode, batchProcess, loopGeneration,
    outputFormat, frameCount, frameDurationMs, background, outputCompression,
    negativePrompt, seed, moderation, inputFidelity, imageStyle, partialImages, userIdentifier,
    setField, pushToast, refreshBatchInputDir,
    openCustomAspectRatioModal, openCustomSizeModal,
  } = state;
  const {
    normalizedSize, normalizedQuality, qualityOptions,
    aspectOptions, activeAspect, handleAspectSelect,
    availableResolutions, activeResolution, handleResolutionSelect, exactSize,
    allowCustomAspectRatios, allowPreciseSizeControl,
    effectiveEditAutoAspectResolution, manualEditAutoAspectActive, editAutoAspectComputedSizeLabel,
    handleEditAutoAspectToggle, handleEditAutoAspectResolutionSelect,
    chooseBatchOutputDir,
  } = buildComposeModel({ ...state, prompt: "" });

  const editMode = mode === "edit";
  // Batch sizing takes over the whole run when it adapts to each source image,
  // so the ratio and resolution picks above stop deciding anything.
  const batchActive = batchProcessEnabledFor(state);
  const batchAutoAspectActive = batchActive && batchProcess.autoAspectResolution !== "";
  const submittedSize = manualEditAutoAspectActive
    ? spacedSize(editAutoAspectComputedSizeLabel)
    : spacedSize(formatSizeValue(normalizedSize));
  const editAutoResolutions = RESOLUTION_PRESETS.filter(
    (item): item is { value: Exclude<ResolutionPreset, "auto">; label: string } =>
      item.value !== "auto" && availableResolutions.includes(item.value),
  );

  return (
    <aside className="wb-insp" aria-label="参数">
      <div className="wb-pane-head"><h2>参数</h2></div>
      <div className="wb-insp-body wb-scroll">
        <section className="wb-grp" id={INSPECTOR_TARGETS.size}>
          <div className="wb-row">
            <span className="wb-lbl">比例</span>
            {allowCustomAspectRatios ? (
              <button type="button" className="wb-link" onClick={openCustomAspectRatioModal}>自定义</button>
            ) : null}
          </div>
          <div className="wb-ratio-grid">
            {aspectOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className="wb-ratio"
                aria-pressed={activeAspect === option.value}
                data-tip={option.auto ? "Auto|让上游决定比例" : option.label}
                onClick={() => handleAspectSelect(option.value)}
              >
                <span
                  className={cx("wb-ratio-shape", option.auto && "is-auto")}
                  style={{ "--w": `${option.w}px`, "--h": `${option.h}px` } as CSSProperties}
                />
                <span className="wb-ratio-label">{option.label}</span>
              </button>
            ))}
          </div>

          {editMode && !batchActive ? (
            <>
              <div className="wb-row">
                <span className="wb-lbl">源图尺寸</span>
                <span className="wb-hint">图生图</span>
              </div>
              <Seg
                fill
                ariaLabel="源图尺寸策略"
                value={manualEditAutoAspectActive ? "auto" : "keep"}
                options={[
                  { value: "keep", label: "沿用上面的比例" },
                  { value: "auto", label: "按源图比例" },
                ]}
                onChange={(value) => handleEditAutoAspectToggle(value === "auto")}
              />
            </>
          ) : null}

          <div className="wb-row">
            <span className="wb-lbl">分辨率</span>
            <span className="wb-insp-end">
              {exactSize ? (
                <span className="wb-tag is-accent">精确 {spacedSize(exactSize.label)}</span>
              ) : submittedSize ? (
                <span className="wb-hint wb-num" data-tip="实际提交给上游的尺寸">{submittedSize}</span>
              ) : null}
              {allowPreciseSizeControl && !manualEditAutoAspectActive ? (
                <button type="button" className="wb-link" onClick={openCustomSizeModal}>精确尺寸…</button>
              ) : null}
            </span>
          </div>
          {manualEditAutoAspectActive ? (
            <Seg
              fill
              ariaLabel="源图比例的分辨率档位"
              value={effectiveEditAutoAspectResolution}
              options={editAutoResolutions.map((item) => ({ value: item.value, label: item.label }))}
              onChange={handleEditAutoAspectResolutionSelect}
            />
          ) : (
            <Seg
              fill
              ariaLabel="分辨率"
              value={activeResolution}
              options={RESOLUTION_PRESETS
                .filter((item) => availableResolutions.includes(item.value))
                .map((item) => ({ value: item.value, label: item.label }))}
              onChange={handleResolutionSelect}
            />
          )}
          {batchAutoAspectActive ? (
            <span className="wb-hint">批处理已按源图比例自动适配，这一批的比例和分辨率由批处理决定。</span>
          ) : null}
        </section>

        <section className="wb-grp" id={INSPECTOR_TARGETS.quality}>
          <div className="wb-row">
            <span className="wb-lbl">质量</span>
            <span className="wb-hint wb-insp-ell">按 {imageModelID || "上游默认"} 的档位</span>
          </div>
          <Seg
            fill
            ariaLabel="质量"
            value={normalizedQuality}
            options={orderedQualityOptions(qualityOptions)}
            onChange={(value) => setField("quality", value)}
          />
          <div className="wb-row">
            <span className="wb-lbl">张数</span>
            {batchActive ? (
              <span className="wb-hint">每张源图各出 1 张</span>
            ) : (
              <Stepper
                value={batchCount}
                min={1}
                max={9}
                label="张数"
                onChange={(value) => setField("batchCount", value)}
              />
            )}
          </div>
        </section>

        <section className="wb-grp" id={INSPECTOR_TARGETS.style}>
          <div className="wb-row"><span className="wb-lbl">风格</span></div>
          <div className="wb-chips">
            <button
              type="button"
              className="wb-chip"
              aria-pressed={!styleTag}
              onClick={() => setField("styleTag", "")}
            >
              默认
            </button>
            {STYLE_CHIPS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                className="wb-chip"
                aria-pressed={styleTag === chip.id}
                data-tip={chip.hint}
                onClick={() => setField("styleTag", styleTag === chip.id ? "" : chip.id)}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </section>

        <WbOutputFold
          outputFormat={outputFormat}
          background={background}
          outputCompression={outputCompression}
          frameCount={frameCount}
          frameDurationMs={frameDurationMs}
          setField={setField}
        />

        <WbAdvancedFold
          mode={mode}
          outputFormat={outputFormat}
          negativePrompt={negativePrompt}
          seed={seed}
          moderation={moderation}
          inputFidelity={inputFidelity}
          imageStyle={imageStyle}
          partialImages={partialImages}
          userIdentifier={userIdentifier}
          setField={setField}
        />

        <WbLoopFold loop={loopGeneration} setField={setField} pushToast={pushToast} />

        <WbBatchFold
          mode={mode}
          batch={batchProcess}
          resolutions={editAutoResolutions}
          editSourceMode={editSourceMode}
          setField={setField}
          refreshInputDir={() => void refreshBatchInputDir()}
          chooseOutputDir={() => void chooseBatchOutputDir()}
        />
      </div>
      <WbPresets />
    </aside>
  );
}
