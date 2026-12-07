// 图里带的生成参数 → 控制台上的参数。
//
// 这是「还原参数」按钮真正干的事：只认白名单里的值，图里写了别的就当没写。
// 刻意不动模式和输入框里的图：图是用户刚拖进来的，不能因为图里记的是文生图就把它
// 清掉或者把模式切走。模型和渠道也不自动切，只在提示里说一句。

import {
  BACKGROUND_OPTIONS,
  IMAGE_STYLE_OPTIONS,
  INPUT_FIDELITY_OPTIONS,
  MODERATION_OPTIONS,
  OUTPUT_FORMAT_OPTIONS,
  QUALITY_OPTIONS,
  type BackgroundValue,
  type ImageStyleValue,
  type InputFidelityValue,
  type ModerationValue,
  type OutputFormatValue,
  type QualityValue,
  type SizeValue,
} from "../types/domain.ts";
import type { EmbeddedImageParams } from "./pngParams.ts";

// 能从图里还原的字段。模式、模型、渠道都不在里面。
export type EmbeddedParamsPatch = {
  prompt?: string;
  negativePrompt?: string;
  size?: SizeValue;
  quality?: QualityValue;
  seed?: number;
  outputFormat?: OutputFormatValue;
  background?: BackgroundValue;
  outputCompression?: number;
  inputFidelity?: InputFidelityValue;
  imageStyle?: ImageStyleValue;
  moderation?: ModerationValue;
};

// 提示词太长的图不往输入框里灌，挡住构造出来的超长文本。
const MAX_RESTORED_PROMPT = 20000;

function oneOf<T extends string>(options: ReadonlyArray<{ value: T }>, value: unknown): T | undefined {
  if (typeof value !== "string") return undefined;
  return options.find((option) => option.value === value)?.value;
}

function cleanText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_RESTORED_PROMPT) return undefined;
  return trimmed;
}

function cleanSize(value: unknown): SizeValue | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "auto") return "auto";
  // 只认 宽x高，而且是正整数。
  if (!/^\d{1,5}x\d{1,5}$/.test(trimmed)) return undefined;
  const [w, h] = trimmed.split("x").map((part) => Number(part));
  if (!w || !h) return undefined;
  return trimmed as SizeValue;
}

function cleanInteger(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  if (rounded < min || rounded > max) return undefined;
  return rounded;
}

/** 图里的参数挑成一份能直接合进 store 的补丁；一个都认不出来时返回空对象。 */
export function embeddedParamsPatch(params: EmbeddedImageParams | null | undefined): EmbeddedParamsPatch {
  const patch: EmbeddedParamsPatch = {};
  if (!params) return patch;

  const prompt = cleanText(params.prompt);
  if (prompt !== undefined) patch.prompt = prompt;
  // 反向词允许清空：图里明确写了空串也照着来。
  if (typeof params.negativePrompt === "string" && params.negativePrompt.length <= MAX_RESTORED_PROMPT) {
    patch.negativePrompt = params.negativePrompt.trim();
  }
  const size = cleanSize(params.size);
  if (size) patch.size = size;
  const quality = oneOf(QUALITY_OPTIONS, params.quality);
  if (quality) patch.quality = quality;
  const seed = cleanInteger(params.seed, 0, Number.MAX_SAFE_INTEGER);
  if (seed !== undefined) patch.seed = seed;
  const outputFormat = oneOf(OUTPUT_FORMAT_OPTIONS, params.outputFormat);
  if (outputFormat) patch.outputFormat = outputFormat;
  const background = oneOf(BACKGROUND_OPTIONS, params.background);
  if (background) patch.background = background;
  const compression = cleanInteger(params.outputCompression, 0, 100);
  if (compression !== undefined) patch.outputCompression = compression;
  const inputFidelity = oneOf(INPUT_FIDELITY_OPTIONS, params.inputFidelity);
  if (inputFidelity) patch.inputFidelity = inputFidelity;
  const imageStyle = oneOf(IMAGE_STYLE_OPTIONS, params.imageStyle);
  if (imageStyle) patch.imageStyle = imageStyle;
  const moderation = oneOf(MODERATION_OPTIONS, params.moderation);
  if (moderation) patch.moderation = moderation;
  return patch;
}

/** 补丁里有没有真东西。空的就别提示用户「可以还原」。 */
export function hasRestorableParams(patch: EmbeddedParamsPatch): boolean {
  return Object.keys(patch).length > 0;
}

/**
 * 图里记的模型和现在用的不一样时给一句话，用在还原后的提示里。
 * 一样、或者图里没记模型时返回空串。
 */
export function modelMismatchNote(params: EmbeddedImageParams | null | undefined, currentModel: string): string {
  const embedded = typeof params?.model === "string" ? params.model.trim() : "";
  if (!embedded) return "";
  if (embedded === currentModel.trim()) return "";
  // 模型和渠道不自动切，只告诉用户这张图当时用的是哪个。
  return `这张图用的是 ${embedded}，没有替你切换模型`;
}
