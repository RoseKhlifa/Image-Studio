// submit 要用的全部输入拍成一份快照。
//
// 为什么要这一层：出图中「加入队列」时要把这一刻输入框里的东西整份留下来，
// 轮到它时按这份出图，不能读输入框当时的内容（用户可能已经在写下一张了）。
// 所以 submit 里读输入的地方全部走这个对象，只有运行状态（isRunning、
// runningJobs、workspaces 这些）还是实时从 store 读。
//
// 字段表就是「submit 会读哪些输入」的清单：submit 里新读一个输入字段时，
// 在这里补一行，队列里的快照才跟得上。

import { formatMoney } from "../lib/upstreamPricing";
import { resolveCompareProfiles, comparePerProfile } from "../lib/compareRun";
import {
  parsePromptVariants,
  promptVariantConfirmTitle,
  promptVariantImageCount,
  promptVariantPlanSentence,
} from "../lib/promptVariants";
import { getForcedKernelRuntimeMode } from "../platform/runtime/hostEvents";
import { estimateCurrentRunCost, runSpendHit } from "./runSpendGuard";
import { requestUIConfirm } from "./uiConfirm";
import {
  batchProcessEnabledFor,
  normalizeBatchCount,
  normalizeBatchProcessConfig,
  normalizeLoopGenerationConfig,
  normalizeLoopGenerationCount,
} from "./workspaceRuntime";
import type { StudioState } from "./studioStore.types";
import type { UpstreamProfile } from "../types/domain";

export const SUBMIT_INPUT_FIELDS = [
  // 渠道和连接
  "apiKey", "baseURL", "profiles", "activeProfileId", "provider", "apiMode",
  "responsesTransport", "requestPolicy", "imagesNewAPICompat", "kernelRuntimeMode",
  "proxyMode", "proxyURL", "textModelID", "imageModelID", "reasoningEffort",
  // 提示词
  "prompt", "negativePrompt", "styleTag", "editKeep", "annotations",
  // 图、蒙版
  "mode", "sources", "currentImage", "editSourceMode", "editAutoAspectResolution",
  "maskDataURL", "maskTargetPath", "strokes",
  // 参数
  "size", "quality", "outputFormat", "frameCount", "frameDurationMs", "seed",
  "background", "outputCompression", "inputFidelity", "imageStyle", "moderation",
  "userIdentifier", "customAspectRatios", "batchCount", "partialImages",
  "protectStreamPreview", "autoRetryEnabled", "autoRetryCount",
  // 批量、循环、对比
  "batchProcess", "loopGeneration", "compareEnabled", "compareProfileIds",
] as const;

export type SubmitInput = Pick<StudioState, (typeof SUBMIT_INPUT_FIELDS)[number]>;

/**
 * 把当前输入拍一份。浅拷贝：store 里这些数组和对象都是整体替换，不就地改，
 * 所以快照拍完之后输入框怎么改都影响不到它。源图对象原样带走，安卓和浏览器
 * 预览要的 imageB64 / imageBlob / memory:// 也就跟着一起留下了。
 */
export function captureSubmitInput(state: StudioState): SubmitInput {
  const input: Record<string, unknown> = {};
  for (const key of SUBMIT_INPUT_FIELDS) input[key] = state[key];
  return input as SubmitInput;
}

export { batchProcessEnabledFor };

export function batchConflictReason(input: SubmitInput): string | null {
  if (!batchProcessEnabledFor(input)) return null;
  if (input.loopGeneration.enabled) return "批处理不能和循环出图同时用，请先关闭其中一个。";
  if (input.compareEnabled) return "对比出图不能和批量处理同时用，先关掉其中一个。";
  if (input.maskDataURL || input.strokes.some((stroke) => !stroke.erase)) {
    return "批量目录处理不支持复用同一张蒙版，请先清空蒙版或退出批处理。";
  }
  const batch = input.batchProcess;
  if (input.kernelRuntimeMode === "remote" || getForcedKernelRuntimeMode() === "remote") {
    return "批处理需要读取本地图片，请先切换到本地内核。";
  }
  if (!batch.discoveredSources.length) return "请先选择批处理文件夹或多张图片。";
  if (batch.outputMode === "custom_dir" && !batch.outputDir.trim()) return "请先选择批处理输出文件夹。";
  if (/[\\/:*?"<>|\x00-\x1f\x7f-\x9f]/.test(batch.fileNamePrefix)) {
    return "文件名前缀不能包含路径分隔符或非法字符。";
  }
  return null;
}

export function loopEnabledFor(input: SubmitInput): boolean {
  if (batchProcessEnabledFor(input)) return false;
  return normalizeLoopGenerationConfig(input.loopGeneration).enabled;
}

/**
 * 这次提交会出几张图。输入框上的张数、队列里每项的张数、要不要先问一句，
 * 以及（之后接上的）费用预估都从这里拿。
 *
 * submit 里除了多渠道对比都直接用它：对比那一路要先去凭据管理器把各渠道的
 * Key 读出来，张数按真正发得出去的渠道算，所以留在 submit 里。
 */
export function plannedRunImageCount(input: SubmitInput): number {
  const batchCount = normalizeBatchCount(input.batchCount);
  if (input.compareEnabled) {
    const targets = resolveCompareProfiles(input.profiles, input.compareProfileIds);
    return targets.length * comparePerProfile(batchCount);
  }
  if (batchProcessEnabledFor(input)) {
    return normalizeBatchProcessConfig(input.batchProcess).discoveredSources.length;
  }
  if (loopEnabledFor(input)) {
    return normalizeLoopGenerationCount(normalizeLoopGenerationConfig(input.loopGeneration).totalCount);
  }
  // 普通出图：提示词变量展开成几种组合，每种各出「张数」张。
  return promptVariantImageCount(parsePromptVariants(input.prompt), batchCount);
}

// 张数多的时候发之前先问一句的门槛。
export const RUN_CONFIRM_IMAGE_THRESHOLD = 4;

/**
 * 要不要先问用户一句，用户同意就返回 true。两种情况会问：
 *  - 提示词变量展开后超过 4 张（普通批量和循环出图的张数是用户自己填的，不打扰）；
 *  - 预计花费超过单次上限或当天上限（没填单价、没设上限就不算）。
 * 两件事都要问时并成一个确认框。换渠道重试的花费按那个渠道的单价算。
 */
export async function confirmPlannedRun(
  input: SubmitInput,
  imageCount: number,
  options: { listPlan?: { lines: string[]; hasVariants: boolean }; profileOverride?: UpstreamProfile | null } = {},
): Promise<boolean> {
  const plan = parsePromptVariants(input.prompt);
  const batchCount = normalizeBatchCount(input.batchCount);
  const askVariants = plan.hasVariants && imageCount > RUN_CONFIRM_IMAGE_THRESHOLD;
  const spend = await runSpendHit(input, { images: imageCount, profileOverride: options.profileOverride });
  if (options.listPlan) {
    const { lines, hasVariants } = options.listPlan;
    const estimate = estimateCurrentRunCost(input, { images: imageCount, profileOverride: options.profileOverride });
    const price = estimate ? ` · 约 ${formatMoney(estimate.amount, estimate.currency)}` : "";
    const preview = lines.slice(0, 5).map((line, i) => `${i + 1}. ${line.length > 80 ? line.slice(0, 80) + "…" : line}`);
    return requestUIConfirm({
      title: spend?.title ?? "逐条出图",
      message: [`${lines.length} 条 · 每${hasVariants ? "种组合" : "条"} ${batchCount} 张 · 共 ${imageCount} 张${price}`,
        spend?.message, ...preview, lines.length > 5 ? "…" : ""].filter(Boolean).join("\n"),
      confirmLabel: spend?.confirmLabel ?? "开始出图",
    });
  }
  if (spend) {
    return requestUIConfirm({
      title: spend.title,
      message: askVariants ? `${promptVariantPlanSentence(plan, batchCount)}${spend.message}` : spend.message,
      confirmLabel: spend.confirmLabel,
    });
  }
  if (!askVariants) return true;
  return requestUIConfirm({
    title: promptVariantConfirmTitle(plan, batchCount),
    confirmLabel: "继续",
  });
}
