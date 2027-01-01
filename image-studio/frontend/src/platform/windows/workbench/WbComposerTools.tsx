import { WbPromptFile } from "./WbPromptFile";
import { useRef } from "react";
import { Braces, ImageIcon, Languages, LoaderCircle, ScanText, Sparkles, WandSparkles } from "lucide-react";
import type { Mode } from "../../../types/domain";
import { aiChannelUnavailableReason, describeAIChannel } from "../../../lib/profiles";
import { insertPromptVariantTemplate } from "../../../lib/promptVariants";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { Seg, type SegOption } from "./wbPrimitives";
import { WbComposerTemplates } from "./WbComposerTemplates";
import { WbEditKeepButton } from "./WbEditKeepPanel";
import { WbReferencesButton } from "./WbReferences";
import { WbWorkflowDialogs } from "./WbScenarioList";
import { useSqueezeToFit } from "./useSqueezeToFit";

const MODES: SegOption<Mode>[] = [
  { value: "generate", label: <><Sparkles className="wb-sm" />文生图</> },
  { value: "edit", label: <><ImageIcon className="wb-sm" />图生图</> },
];

// AI 渠道用不了时的提示放长文本气泡里，原因可能带渠道名，单行放不下。
const NO_AI_TIP_SUB = "点标题栏的上游按钮可以换 AI 渠道";

// 和 WbScenarioList 用同一个选择器找输入框：它是受控组件，光标位置只能从
// DOM 上拿。
const PROMPT_SELECTOR = "textarea.wb-prompt";

// 在光标处插入一组变量 {|}。选中了一段文字就把它当第一个选项。
function insertVariableAtCursor(): void {
  if (typeof document === "undefined") return;
  const field = document.querySelector<HTMLTextAreaElement>(PROMPT_SELECTOR);
  const state = useStudioStore.getState();
  const prompt = state.prompt;
  const start = field ? field.selectionStart ?? prompt.length : prompt.length;
  const end = field ? field.selectionEnd ?? start : prompt.length;
  const next = insertPromptVariantTemplate(prompt, start, end);
  state.setField("prompt", next.prompt);
  if (!field) return;
  // 等 React 把新值渲染上去，再把光标放到两个竖线之间。
  setTimeout(() => {
    field.focus();
    field.setSelectionRange(next.cursor, next.cursor);
  }, 0);
}

// Mode switch plus the three prompt tools.
export function WbComposerTools() {
  const {
    mode, setField, isOptimizingPrompt, isInferringPrompt, isTranslatingPrompt,
    optimizePrompt, inferPromptFromCanvas, translatePrompt,
  } = useStudioFields([
    "mode", "setField", "isOptimizingPrompt", "isInferringPrompt", "isTranslatingPrompt",
    "optimizePrompt", "inferPromptFromCanvas", "translatePrompt",
  ]);
  // Derived booleans, so typing only re-renders this row when the prompt
  // changes between empty and non-empty.
  const listLoaded = useStudioStore(s => !!s.promptLists[s.activeWorkspaceId]);
  const hasPrompt = useStudioStore((state) => state.prompt.trim().length > 0);
  const hasCanvasImage = useStudioStore((state) => state.currentImage !== null);
  // Why optimize / describe can't run (same rule the store uses when it
  // resolves the AI 渠道); empty = ready. A string, so this only re-renders
  // when the reason changes.
  const aiBlock = useStudioStore((state) => {
    const channel = describeAIChannel(state.profiles, state.aiProfileId, state.activeProfileId);
    if (channel.kind === "follow-unavailable") return aiChannelUnavailableReason(channel);
    if (!channel.profile.baseURL.trim()) return `AI 渠道「${channel.profile.name}」还没填 BASE_URL`;
    return "";
  });
  const aiReady = !aiBlock;
  const busy = isOptimizingPrompt || isInferringPrompt || isTranslatingPrompt;
  const noAITip = { "data-tip": aiBlock, "data-tip-long": "", "data-tip-sub": NO_AI_TIP_SUB };
  // 图生图下有七个工具，最小窗口放不下文字时全部只留图标（每个都有提示气泡）。
  const rowRef = useRef<HTMLDivElement | null>(null);
  useSqueezeToFit(rowRef, 1);

  const optimizeTip = !hasPrompt
    ? { "data-tip": "先写提示词|优化会在现有内容上改写" }
    : !aiReady
      ? noAITip
      : { "data-tip": "AI 优化提示词|用 AI 渠道改写" };
  const translateTip = !hasPrompt
    ? { "data-tip": "先写提示词|中英互译，不扩写" }
    : !aiReady
      ? noAITip
      : { "data-tip": "直译|中英互译，忠实翻译不扩写" };
  const inferTip = !hasCanvasImage
    ? { "data-tip": "画布上还没有图|先生成或打开一张图" }
    : !aiReady
      ? noAITip
      : { "data-tip": "图片反推|把画布上的图写成提示词" };

  return (
    <div className="wb-cmp-top" ref={rowRef}>
      <Seg size="sm" ariaLabel="模式" value={mode} options={MODES} onChange={(next) => setField("mode", next)} />
      {listLoaded ? <div className="wb-cmp-tools">
        <WbReferencesButton />
        {mode === "edit" ? <WbEditKeepButton /> : null}
      </div> : <div className="wb-cmp-tools">
        <WbPromptFile />
        <WbComposerTemplates />
        <WbReferencesButton />
        {/* 保持不变只在图生图时有意义。 */}
        {mode === "edit" ? <WbEditKeepButton /> : null}
        <button
          type="button"
          className="wb-btn-ghost"
          data-tip="写成 {红色|蓝色} 这样，每种组合各出一轮"
          data-tip-long=""
          data-tip-sub="插入变量"
          onClick={insertVariableAtCursor}
        >
          <Braces className="wb-sm" />
          <span className="wb-t">变量</span>
        </button>
        <button
          type="button"
          className="wb-btn-ghost"
          disabled={!hasPrompt || !aiReady || busy}
          {...optimizeTip}
          onClick={() => void optimizePrompt()}
        >
          {isOptimizingPrompt ? <LoaderCircle className="wb-sm wb-spin" /> : <WandSparkles className="wb-sm" />}
          <span className="wb-t">{isOptimizingPrompt ? "优化中" : "优化"}</span>
        </button>
        <button
          type="button"
          className="wb-btn-ghost"
          disabled={!hasPrompt || !aiReady || busy}
          {...translateTip}
          onClick={() => void translatePrompt()}
        >
          {isTranslatingPrompt ? <LoaderCircle className="wb-sm wb-spin" /> : <Languages className="wb-sm" />}
          <span className="wb-t">{isTranslatingPrompt ? "翻译中" : "直译"}</span>
        </button>
        <button
          type="button"
          className="wb-btn-ghost"
          disabled={!hasCanvasImage || !aiReady || busy}
          {...inferTip}
          onClick={() => void inferPromptFromCanvas()}
        >
          {isInferringPrompt ? <LoaderCircle className="wb-sm wb-spin" /> : <ScanText className="wb-sm" />}
          <span className="wb-t">{isInferringPrompt ? "反推中" : "反推"}</span>
        </button>
      </div>}
      {/* 素材库的收藏和管理弹窗，别处只改 store 状态。 */}
      <WbWorkflowDialogs />
    </div>
  );
}
