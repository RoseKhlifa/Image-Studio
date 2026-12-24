import { useStudioFields } from "../../../../state/useStudioFields";
import { useStudioStore } from "../../../../state/studioStore";
import { availableQualityOptions, normalizeQualitySelection } from "../../../../components/panel/panelOptions";
import {
  availableResolutionPresets, buildReferenceAspectRatio, buildReferenceResolutionSizeSelection,
  deriveAspectPreset, deriveExactSizeSelection, deriveResolutionPreset, formatSizeValue,
  listAspectPresetOptions, normalizeResolutionSelection, normalizeSizeSelection,
  supportsCustomAspectRatios, supportsPreciseSizeControl, type AspectPreset, type ResolutionPreset,
} from "../../../../components/panel/sizeCapabilities";
import { buildAndroidAspectSizeSelection, buildAndroidResolutionSizeSelection } from "../../parameters/androidSizeSelection";
import type { SizeValue } from "../../../../types/domain";

const advancedKeys = [
  "outputFormat", "seed", "background", "negativePrompt", "inputFidelity", "imageStyle",
  "moderation", "userIdentifier", "outputCompression", "partialImages",
] as const;
// Preview frames are lowered automatically on Android (stream preview protection),
// so a changed value is not a choice the user made and should not light the chip.
const countedKeys = advancedKeys.filter(key => key !== "partialImages");

// The app's own presets (panelOptions ASPECT_OPTIONS), portrait before landscape.
const order = ["auto", "1:1", "2:3", "9:16", "3:2", "16:9"];

export function useParameters() {
  const state = useStudioFields([
    ...advancedKeys, "size", "quality", "styleTag", "batchCount", "loopGeneration", "sources",
    "editAutoAspectResolution", "apiMode", "requestPolicy", "imageModelID", "customAspectRatios",
    "presets", "selectedPresetId", "frameCount", "frameDurationMs", "setField",
    "openCustomAspectRatioModal", "openCustomSizeModal",
  ]);
  const { apiMode, requestPolicy, imageModelID, customAspectRatios, setField, editAutoAspectResolution } = state;
  const input = { apiMode, requestPolicy, imageModelID };
  const first = state.sources[0];
  const reference = first?.previewWidth && first.previewHeight
    ? { width: first.previewWidth, height: first.previewHeight } : null;
  const custom = supportsCustomAspectRatios(input);
  // The first attachment's ratio is offered as a temporary choice. It never
  // changes the user's saved custom ratio collection.
  const ratios = [...customAspectRatios];
  if (custom && reference) {
    const ratio = buildReferenceAspectRatio(reference.width, reference.height, ratios);
    if (ratio && !ratios.some(item => item.id === ratio.id)) ratios.push(ratio);
  }
  const aspects = listAspectPresetOptions(input, ratios);
  const rank = (item: typeof aspects[number]) => {
    const index = order.indexOf(item.auto ? "auto" : item.label);
    return index < 0 ? order.length : index;
  };
  aspects.sort((a, b) => rank(a) - rank(b));

  const size = normalizeSizeSelection(state.size, input, customAspectRatios);
  const aspect = deriveAspectPreset(size, ratios);
  const resolution = deriveResolutionPreset(size);
  const following = !!first && editAutoAspectResolution !== "";
  const normalized = normalizeResolutionSelection(editAutoAspectResolution || "1k", input);
  const followResolution = normalized === "auto" ? "1k" : normalized;
  const exact = following ? null : deriveExactSizeSelection(size, input, ratios);
  const pixels = following
    ? reference ? buildReferenceResolutionSizeSelection(followResolution, reference, input, customAspectRatios) : null
    : size;
  const activeResolution = following ? followResolution : exact ? null : resolution;
  const activeAspect = following || exact ? null : aspect;
  const aspectName = following ? "跟随源图" : aspect === "auto" ? "自动" : aspects.find(a => a.value === aspect)?.label;
  const sizeLabel = exact?.label ?? [aspectName, activeResolution !== "auto" && activeResolution?.toUpperCase()].filter(Boolean).join(" · ");
  const defaults = useStudioStore.getInitialState();
  const advancedCount = countedKeys.filter(key => state[key] !== defaults[key]).length
    + Number(!!exact) + Number(state.loopGeneration.enabled);

  return {
    ...state, aspects, activeAspect, activeResolution, custom, following, advancedCount, sizeLabel,
    precise: supportsPreciseSizeControl(input),
    pixelLabel: pixels && pixels !== "auto" ? formatSizeValue(pixels).replace("×", " × ") : "",
    quality: normalizeQualitySelection(state.quality, imageModelID),
    qualities: availableQualityOptions(imageModelID),
    resolutions: availableResolutionPresets(input).filter(r => !following || r !== "auto"),
    countLabel: state.loopGeneration.enabled ? `循环 ${state.loopGeneration.totalCount} 张` : `${state.batchCount} 张`,
    toggleFollow: () => setField("editAutoAspectResolution", following ? "" : followResolution),
    selectAspect: (next: AspectPreset) => setField("size", buildAndroidAspectSizeSelection(next, resolution, input, ratios)),
    selectResolution(next: ResolutionPreset) {
      if (following && next !== "auto") return setField("editAutoAspectResolution", next);
      const refAspect = reference ? deriveAspectPreset(`${reference.width}x${reference.height}` as SizeValue, ratios) : null;
      setField("size", buildAndroidResolutionSizeSelection(aspect, next, input, ratios, refAspect));
    },
  };
}
