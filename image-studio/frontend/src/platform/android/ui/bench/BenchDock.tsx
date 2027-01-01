import { PromptFileButton } from "../../../../components/panel/usePromptFile";
import { useLayoutEffect, useState, type RefObject } from "react";
import { Brush, SlidersHorizontal, Sparkles } from "lucide-react";
import { qualityLabel } from "../../../../components/history/historyLabels";
import { pickAIProfile } from "../../../../lib/profiles";
import { useStudioStore } from "../../../../state/studioStore";
import { useStudioFields } from "../../../../state/useStudioFields";
import { useChat } from "../contracts";
import { openImageServiceSetup } from "../agent/ImageServiceSetup";
import { SetupBanner } from "../setup/SetupBanner";
import { isImageServiceConfigured } from "../setup/setupState";
import { useParameters } from "../params/useParameters";

type Props = {
  inputRef: RefObject<HTMLTextAreaElement>;
};

export function BenchDock({ inputRef }: Props) {
  const { chat, nav } = useChat();
  const params = useParameters();
  const {
    prompt,
    sources,
    maskDataURL,
    strokes,
    imageModelID,
    isRunning,
    isOptimizingPrompt,
    isInferringPrompt,
    errorMessage,
    setField,
    pushToast,
    optimizePrompt,
  } = useStudioFields([
    "prompt",
    "sources",
    "maskDataURL",
    "strokes",
    "imageModelID",
    "isRunning",
    "isOptimizingPrompt",
    "isInferringPrompt",
    "errorMessage",
    "setField",
    "pushToast",
    "optimizePrompt",
  ]);
  const aiReady = useStudioStore((s) => !!pickAIProfile(s.profiles, s.aiProfileId, s.activeProfileId)?.baseURL.trim());
  const configured = useStudioStore(isImageServiceConfigured);
  const activeProfile = useStudioStore((s) => s.profiles.find((p) => p.id === s.activeProfileId));
  const [composing, setComposing] = useState(false);

  const locked =
    chat.busy || isRunning || chat.running.has(chat.current) || isOptimizingPrompt || isInferringPrompt;
  const canGenerate = !locked && !composing && !!prompt.trim();
  const hasMask = !!maskDataURL || strokes.some((s) => !s.erase);
  const paramSummary = [params.sizeLabel, qualityLabel(params.quality), params.countLabel].filter(Boolean).join(" · ");
  const modelLabel = imageModelID || activeProfile?.name || "未选模型";

  useLayoutEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  }, [prompt, inputRef]);

  return (
    <>
      <SetupBanner variant="bench" />
      <div className="isc-bench-dock">
      <textarea
        ref={inputRef}
        rows={1}
        className="isc-bench-prompt"
        aria-label="画面描述"
        placeholder={
          hasMask
            ? "描述涂抹区域要改成什么…"
            : sources.length
              ? "描述想怎么修改这张图…"
              : "输入提示词，描述你想画的画面…"
        }
        value={prompt}
        readOnly={chat.busy || isOptimizingPrompt || isInferringPrompt}
        onChange={(e) => setField("prompt", e.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />

      {errorMessage && !isRunning && (
        <div className="isc-bench-error" role="alert">
          {errorMessage}
        </div>
      )}

      <div className="isc-bench-dock-row">
        <div className="isc-bench-chips">
          <button
            type="button"
            className="isc-bench-chip"
            data-on="true"
            aria-label="调整参数"
            onClick={() => nav.show({ kind: "params", section: "size" })}
          >
            <SlidersHorizontal size={14} strokeWidth={2} />
            {paramSummary}
          </button>
          <button
            type="button"
            className="isc-bench-chip"
            aria-label={configured ? "切换模型或画图服务" : "去连接画图服务"}
            onClick={() => (configured ? nav.show({ kind: "profiles" }) : openImageServiceSetup())}
          >
            {modelLabel}
          </button>
        </div>

        <PromptFileButton iconOnly className="isc-bench-chip" disabled={locked} />
        <button
          type="button"
          className="isc-bench-magic"
          aria-disabled={!aiReady || !canGenerate}
          onClick={() => {
            if (!aiReady) pushToast("先在设置里配置 AI 渠道，就能帮你写提示词了", "info");
            else if (!prompt.trim()) pushToast("先写下你的想法吧", "info");
            else if (!locked) void optimizePrompt();
          }}
        >
          <Sparkles size={16} />
          {isOptimizingPrompt ? "在写了" : "帮我写"}
        </button>

        <button
          type="button"
          className="isc-bench-go"
          disabled={!canGenerate}
          onClick={() => {
            if (!canGenerate) return;
            if (!isImageServiceConfigured(useStudioStore.getState())) {
              openImageServiceSetup();
              return;
            }
            void chat.send();
          }}
        >
          <Brush size={16} />
          生成
        </button>
      </div>
    </div>
    </>
  );
}
