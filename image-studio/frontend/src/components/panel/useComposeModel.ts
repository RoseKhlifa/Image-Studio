import { ChooseDirectory } from "../../platform/runtime/host";
import { pickAIProfile } from "../../lib/profiles";
import type { StudioState } from "../../state/studioStore.types";
import { useStudioFields } from "../../state/useStudioFields";
import type { SizeValue } from "../../types/domain";
import { availableQualityOptions, normalizeQualitySelection, STYLE_CHIPS } from "./panelOptions";
import {
  RESOLUTION_PRESETS,
  aspectPresetLabel,
  availableResolutionPresets,
  buildAspectSizeSelection,
  buildReferenceAspectRatio,
  buildReferenceResolutionSizeSelection,
  buildResolutionSizeSelection,
  deriveAspectPreset,
  deriveExactSizeSelection,
  deriveResolutionPreset,
  formatSizeValue,
  listAspectPresetOptions,
  normalizeResolutionSelection,
  normalizeSizeSelection,
  supportsCustomAspectRatios,
  supportsPreciseSizeControl,
} from "./sizeCapabilities";

// Store fields the compose model reads. Kept in one list so the desktop panel
// and the Windows inspector subscribe to the same slice.
export const COMPOSE_MODEL_FIELDS = [
  "mode", "prompt", "size", "quality", "styleTag",
  "negativePrompt", "outputFormat", "frameCount", "frameDurationMs", "background",
  "outputCompression", "inputFidelity", "imageStyle", "moderation", "partialImages",
  "userIdentifier", "seed", "loopGeneration",
  "editSourceMode", "editAutoAspectResolution", "batchProcess",
  "sources", "currentImage",
  "apiMode", "requestPolicy", "imageModelID", "customAspectRatios",
  "profiles", "aiProfileId", "activeProfileId",
  "setField",
] as const satisfies ReadonlyArray<keyof StudioState>;

export type ComposeModelInput = Pick<StudioState, (typeof COMPOSE_MODEL_FIELDS)[number]>;

// Everything the parameter panels derive from the store: the size capability
// for the active model, the current ratio / resolution / quality picks with
// their labels, and the handlers that turn a pick back into store values.
export function buildComposeModel(state: ComposeModelInput) {
  const {
    mode, prompt, size, quality, styleTag,
    negativePrompt, outputFormat, frameCount, frameDurationMs, background,
    outputCompression, inputFidelity, imageStyle, moderation, partialImages,
    userIdentifier, seed, loopGeneration,
    editSourceMode, editAutoAspectResolution, batchProcess,
    sources, currentImage,
    apiMode, requestPolicy, imageModelID, customAspectRatios,
    profiles, aiProfileId, activeProfileId,
    setField,
  } = state;

  // Same rule the store uses when it runs optimize / describe.
  const aiProfile = pickAIProfile(profiles, aiProfileId, activeProfileId);
  const aiReady = !!aiProfile?.baseURL.trim();
  const capabilityInput = { apiMode, requestPolicy, imageModelID };
  const normalizedSize = normalizeSizeSelection(size, capabilityInput, customAspectRatios);
  const normalizedQuality = normalizeQualitySelection(quality, imageModelID);
  const qualityOptions = availableQualityOptions(imageModelID);
  const allowCustomAspectRatios = supportsCustomAspectRatios(capabilityInput);
  const allowPreciseSizeControl = supportsPreciseSizeControl(capabilityInput);
  const referenceDimensions = sources[0]?.previewWidth && sources[0]?.previewHeight
    ? { width: sources[0].previewWidth, height: sources[0].previewHeight }
    : currentImage?.previewWidth && currentImage?.previewHeight
      ? { width: currentImage.previewWidth, height: currentImage.previewHeight }
      : null;
  const referenceAspectRatio = referenceDimensions
    ? buildReferenceAspectRatio(referenceDimensions.width, referenceDimensions.height, customAspectRatios)
    : null;
  const sizingAspectRatios = referenceAspectRatio && !customAspectRatios.some((item) => item.id === referenceAspectRatio.id)
    ? [...customAspectRatios, referenceAspectRatio]
    : customAspectRatios;
  const activeStyleLabel = STYLE_CHIPS.find((item) => item.id === styleTag)?.label ?? styleTag;
  const aspectOptions = listAspectPresetOptions(capabilityInput, sizingAspectRatios);
  const exactSize = deriveExactSizeSelection(normalizedSize, capabilityInput, sizingAspectRatios);
  const derivedAspect = deriveAspectPreset(normalizedSize, sizingAspectRatios);
  const derivedResolution = deriveResolutionPreset(normalizedSize);
  const normalizedEditAutoAspectResolution = normalizeResolutionSelection(editAutoAspectResolution || "1k", capabilityInput);
  const effectiveEditAutoAspectResolution = normalizedEditAutoAspectResolution === "auto"
    ? "1k"
    : normalizedEditAutoAspectResolution;
  const manualEditAutoAspectActive = mode === "edit" && editSourceMode === "manual" && editAutoAspectResolution !== "";
  const editAutoAspectComputedSizeLabel = manualEditAutoAspectActive && referenceDimensions
    ? formatSizeValue(buildReferenceResolutionSizeSelection(
        effectiveEditAutoAspectResolution,
        referenceDimensions,
        capabilityInput,
        customAspectRatios,
      ))
    : null;
  const activeAspect = exactSize ? null : derivedAspect;
  const activeResolution = exactSize ? null : derivedResolution;
  const activeAspectLabel = manualEditAutoAspectActive
    ? "按源图自动适配"
    : exactSize
      ? "精确尺寸"
      : aspectPresetLabel(derivedAspect, sizingAspectRatios);
  const activeResolutionLabel = manualEditAutoAspectActive
    ? effectiveEditAutoAspectResolution.toUpperCase()
    : exactSize
      ? exactSize.label
      : (RESOLUTION_PRESETS.find((item) => item.value === derivedResolution)?.label ?? derivedResolution);
  const activeQualityLabel = qualityOptions.find((item) => item.value === normalizedQuality)?.label ?? normalizedQuality;
  const availableResolutions = availableResolutionPresets(capabilityInput);
  const optimizeReady = !!(prompt.trim() && aiReady);
  const advancedSummary = [
    negativePrompt.trim() ? "已填负向提示词" : "无负向限制",
    outputFormat.toUpperCase(),
    outputFormat === "gif" ? `${frameCount} 帧 · 每帧 ${frameDurationMs} ms` : null,
    outputFormat === "gif" || outputFormat === "svg" ? null : `背景 ${background}`,
    outputFormat === "png" || outputFormat === "gif" || outputFormat === "svg" ? null : `压缩 ${outputCompression}`,
    inputFidelity === "auto" ? null : `保真 ${inputFidelity}`,
    imageStyle === "default" ? null : `图风 ${imageStyle}`,
    `审核 ${moderation}`,
    `预览 ${outputFormat === "gif" || outputFormat === "svg" || partialImages === 0 ? "仅最终结果" : `${partialImages} 帧`}`,
    userIdentifier.trim() ? "用户标识 已填" : null,
    seed > 0 ? `Seed ${seed}` : "随机 Seed",
  ].filter(Boolean).join(" · ");
  const submitLabel = loopGeneration.enabled
    ? (mode === "edit" ? "循环编辑" : "循环生成")
    : (mode === "edit" ? "编辑" : "生成");

  function handleAspectSelect(aspect: typeof activeAspect) {
    setField("size", buildAspectSizeSelection(
      aspect ?? derivedAspect,
      derivedResolution,
      capabilityInput,
      customAspectRatios,
    ));
  }

  function handleResolutionSelect(resolution: typeof activeResolution) {
    const referenceAspectPreset = referenceDimensions
      ? deriveAspectPreset(
          `${referenceDimensions.width}x${referenceDimensions.height}` as SizeValue,
          sizingAspectRatios,
        )
      : null;
    setField("size", buildResolutionSizeSelection(
      derivedAspect,
      resolution ?? derivedResolution,
      capabilityInput,
      sizingAspectRatios,
      referenceAspectPreset,
    ));
  }

  function handleEditAutoAspectToggle(enabled: boolean) {
    setField(
      "editAutoAspectResolution",
      enabled ? effectiveEditAutoAspectResolution : "",
    );
  }

  function handleEditAutoAspectResolutionSelect(resolution: typeof effectiveEditAutoAspectResolution) {
    setField("editAutoAspectResolution", resolution);
  }

  async function chooseBatchOutputDir() {
    const chosen = await ChooseDirectory("选择批处理输出目录").catch(() => "");
    if (!chosen) return;
    setField("batchProcess", { ...batchProcess, outputDir: chosen, outputMode: "custom_dir" });
  }

  return {
    aiReady,
    capabilityInput,
    normalizedSize,
    normalizedQuality,
    qualityOptions,
    allowCustomAspectRatios,
    allowPreciseSizeControl,
    referenceDimensions,
    sizingAspectRatios,
    activeStyleLabel,
    aspectOptions,
    exactSize,
    derivedAspect,
    derivedResolution,
    effectiveEditAutoAspectResolution,
    manualEditAutoAspectActive,
    editAutoAspectComputedSizeLabel,
    activeAspect,
    activeResolution,
    activeAspectLabel,
    activeResolutionLabel,
    activeQualityLabel,
    availableResolutions,
    optimizeReady,
    advancedSummary,
    submitLabel,
    handleAspectSelect,
    handleResolutionSelect,
    handleEditAutoAspectToggle,
    handleEditAutoAspectResolutionSelect,
    chooseBatchOutputDir,
  };
}

export type ComposeModel = ReturnType<typeof buildComposeModel>;

export function useComposeModel(): ComposeModel & ComposeModelInput {
  const state = useStudioFields(COMPOSE_MODEL_FIELDS);
  return { ...state, ...buildComposeModel(state) };
}
