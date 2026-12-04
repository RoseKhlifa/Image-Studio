import { ImageIcon, LoaderCircle, ScanText, Sparkles, WandSparkles } from "lucide-react";
import type { Mode } from "../../../types/domain";
import { pickAIProfile } from "../../../lib/profiles";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { Seg, type SegOption } from "./wbPrimitives";
import { WbComposerTemplates } from "./WbComposerTemplates";

const MODES: SegOption<Mode>[] = [
  { value: "generate", label: <><Sparkles className="wb-sm" />文生图</> },
  { value: "edit", label: <><ImageIcon className="wb-sm" />图生图</> },
];

const NO_AI_TIP = "还没有 AI 渠道|在上游配置里指定一个 Responses 配置";

// Mode switch plus the three prompt tools.
export function WbComposerTools() {
  const { mode, setField, isOptimizingPrompt, isInferringPrompt, optimizePrompt, inferPromptFromCanvas } = useStudioFields([
    "mode", "setField", "isOptimizingPrompt", "isInferringPrompt", "optimizePrompt", "inferPromptFromCanvas",
  ]);
  // Derived booleans, so typing only re-renders this row when the prompt
  // changes between empty and non-empty.
  const hasPrompt = useStudioStore((state) => state.prompt.trim().length > 0);
  const hasCanvasImage = useStudioStore((state) => state.currentImage !== null);
  // Same fallback order the store uses when it resolves the AI 渠道.
  const aiReady = useStudioStore((state) => {
    const profile = pickAIProfile(state.profiles, state.aiProfileId, state.activeProfileId);
    return !!profile?.baseURL.trim();
  });
  const busy = isOptimizingPrompt || isInferringPrompt;

  const optimizeTip = !hasPrompt
    ? "先写提示词|优化会在现有内容上改写"
    : !aiReady
      ? NO_AI_TIP
      : "AI 优化提示词|用 AI 渠道改写";
  const inferTip = !hasCanvasImage
    ? "画布上还没有图|先生成或打开一张图"
    : !aiReady
      ? NO_AI_TIP
      : "图片反推|把画布上的图写成提示词";

  return (
    <div className="wb-cmp-top">
      <Seg size="sm" ariaLabel="模式" value={mode} options={MODES} onChange={(next) => setField("mode", next)} />
      <div className="wb-cmp-tools">
        <WbComposerTemplates />
        <button
          type="button"
          className="wb-btn-ghost"
          disabled={!hasPrompt || !aiReady || busy}
          data-tip={optimizeTip}
          onClick={() => void optimizePrompt()}
        >
          {isOptimizingPrompt ? <LoaderCircle className="wb-sm wb-spin" /> : <WandSparkles className="wb-sm" />}
          <span className="wb-t">{isOptimizingPrompt ? "优化中" : "优化"}</span>
        </button>
        <button
          type="button"
          className="wb-btn-ghost"
          disabled={!hasCanvasImage || !aiReady || busy}
          data-tip={inferTip}
          onClick={() => void inferPromptFromCanvas()}
        >
          {isInferringPrompt ? <LoaderCircle className="wb-sm wb-spin" /> : <ScanText className="wb-sm" />}
          <span className="wb-t">{isInferringPrompt ? "反推中" : "反推"}</span>
        </button>
      </div>
    </div>
  );
}
