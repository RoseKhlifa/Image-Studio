import type {
  AutoAspectResolutionPreset,
  BackgroundValue,
  ImageStyleValue,
  InputFidelityValue,
  ModerationValue,
  OutputFormatValue,
  Preset,
  QualityValue,
  SizeValue,
} from "../types/domain";
import { normalizeGIFFrameCount, normalizeGIFFrameDurationMs } from "../../../../shared/kernel/requestModel.js";

export type PresetEditableFields = Pick<Preset, "name" | "size" | "quality" | "outputFormat" | "batchCount" | "styleTag">;

export type PresetStateSnapshot = {
  size: SizeValue;
  quality: QualityValue;
  outputFormat: OutputFormatValue;
  frameCount?: number;
  frameDurationMs?: number;
  negativePrompt: string;
  background: BackgroundValue;
  outputCompression: number;
  inputFidelity: InputFidelityValue;
  imageStyle: ImageStyleValue;
  moderation: ModerationValue;
  batchCount: number;
  styleTag: string;
  editAutoAspectResolution: AutoAspectResolutionPreset;
};

export function pickPresetStateSnapshot(source: PresetStateSnapshot): PresetStateSnapshot {
  return {
    size: source.size,
    quality: source.quality,
    outputFormat: source.outputFormat,
    frameCount: normalizeGIFFrameCount(source.frameCount),
    frameDurationMs: normalizeGIFFrameDurationMs(source.frameDurationMs),
    negativePrompt: source.negativePrompt,
    background: source.background,
    outputCompression: source.outputCompression,
    inputFidelity: source.inputFidelity,
    imageStyle: source.imageStyle,
    moderation: source.moderation,
    batchCount: source.batchCount,
    styleTag: source.styleTag,
    editAutoAspectResolution: source.editAutoAspectResolution,
  };
}

export function buildPresetFromSnapshot(name: string, id: string, source: PresetStateSnapshot): Preset {
  return {
    id,
    name: name.trim(),
    ...pickPresetStateSnapshot(source),
  };
}

export function buildPresetPatch(preset: Preset, current: PresetStateSnapshot): PresetStateSnapshot {
  return {
    size: preset.size,
    quality: preset.quality,
    outputFormat: preset.outputFormat ?? current.outputFormat,
    frameCount: normalizeGIFFrameCount(preset.frameCount ?? current.frameCount),
    frameDurationMs: normalizeGIFFrameDurationMs(preset.frameDurationMs ?? current.frameDurationMs),
    negativePrompt: preset.negativePrompt,
    background: preset.background ?? current.background,
    outputCompression: preset.outputCompression ?? current.outputCompression,
    inputFidelity: preset.inputFidelity ?? current.inputFidelity,
    imageStyle: preset.imageStyle ?? current.imageStyle,
    moderation: preset.moderation ?? current.moderation,
    batchCount: preset.batchCount,
    styleTag: preset.styleTag ?? current.styleTag,
    editAutoAspectResolution: preset.editAutoAspectResolution ?? "",
  };
}

export function presetMatchesSnapshot(preset: Preset, current: PresetStateSnapshot): boolean {
  const patch = buildPresetPatch(preset, current);
  return (
    patch.size === current.size
    && patch.quality === current.quality
    && patch.outputFormat === current.outputFormat
    && (patch.outputFormat !== "gif" || (
      patch.frameCount === normalizeGIFFrameCount(current.frameCount)
      && patch.frameDurationMs === normalizeGIFFrameDurationMs(current.frameDurationMs)
    ))
    && patch.negativePrompt === current.negativePrompt
    && patch.background === current.background
    && patch.outputCompression === current.outputCompression
    && patch.inputFidelity === current.inputFidelity
    && patch.imageStyle === current.imageStyle
    && patch.moderation === current.moderation
    && patch.batchCount === current.batchCount
    && patch.styleTag === current.styleTag
    && patch.editAutoAspectResolution === current.editAutoAspectResolution
  );
}

export function findMatchingPresetId(presets: Preset[], current: PresetStateSnapshot): string | null {
  return presets.find((preset) => presetMatchesSnapshot(preset, current))?.id ?? null;
}

export function normalizeSelectedPresetId(presets: Preset[], selectedPresetId: string | null): string | null {
  if (!selectedPresetId) return null;
  return presets.some((preset) => preset.id === selectedPresetId) ? selectedPresetId : null;
}

export function nextDefaultPresetName(presets: Preset[] = []): string {
  const usedNumbers = new Set<number>();
  for (const preset of presets) {
    const match = preset.name.trim().match(/^配置\s*(\d+)$/);
    if (!match) continue;
    const value = Number(match[1]);
    if (Number.isInteger(value) && value > 0) usedNumbers.add(value);
  }
  let index = 1;
  while (usedNumbers.has(index)) index += 1;
  return `配置${index}`;
}

// ---- 绑定渠道 ----
// 预设可以绑一个出图渠道（草图档走便宜的渠道、终稿档走好的那个）。绑定只是个 id：
// 渠道可能在存完预设之后被删掉，所以用之前都要先看它还在不在。

/** 存进预设的绑定渠道 id：空字符串、空白都算不绑定。 */
export function cleanPresetProfileId(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** 预设绑定的那条渠道，没绑定或者渠道已经删掉了就是 null。 */
export function presetBoundProfile<T extends { id: string }>(
  preset: Pick<Preset, "profileId">,
  profiles: readonly T[],
): T | null {
  const id = cleanPresetProfileId(preset.profileId);
  if (!id) return null;
  return profiles.find((profile) => profile.id === id) ?? null;
}

/** 预设绑了渠道，但那条渠道已经不在了。应用时只能应用参数。 */
export function presetProfileMissing(
  preset: Pick<Preset, "profileId">,
  profiles: ReadonlyArray<{ id: string }>,
): boolean {
  return !!cleanPresetProfileId(preset.profileId) && !presetBoundProfile(preset, profiles);
}

/** 预设标签上显示的渠道名；没绑定返回空字符串，渠道被删了返回「渠道已删除」。 */
export function presetProfileLabel(
  preset: Pick<Preset, "profileId">,
  profiles: ReadonlyArray<{ id: string; name: string }>,
): string {
  if (!cleanPresetProfileId(preset.profileId)) return "";
  const bound = presetBoundProfile(preset, profiles);
  if (!bound) return "渠道已删除";
  return bound.name.trim() || "未命名渠道";
}
