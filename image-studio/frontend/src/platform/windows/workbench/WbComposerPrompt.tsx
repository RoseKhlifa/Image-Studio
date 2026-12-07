import { useLayoutEffect, useRef } from "react";
import { Undo2 } from "lucide-react";
import { promptTranslationRevertText } from "../../../lib/promptTranslate";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import "./wb-translate.css";

const PLACEHOLDER = {
  generate: "描述你想要的画面，越具体越好…",
  edit: "说说要怎么改这张图，例如：把背景换成黄昏的海边",
} as const;

// The only part of the workbench that subscribes to `prompt`, so typing
// re-renders this leaf and the character count and nothing else.
export function WbComposerPrompt() {
  const { prompt, mode, setField, restorePromptTranslation } = useStudioFields([
    "prompt", "mode", "setField", "restorePromptTranslation",
  ]);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  // 直译后输入框里还是译文时才给「切回原文」；一改就没了，所以这里只订阅
  // 有没有可切，不订阅原文本身。
  const canRevertTranslation = useStudioStore(
    (state) => promptTranslationRevertText(state.prompt, state.promptTranslation) !== null,
  );

  // Grow with the text. CSS clamps the box between 3 and 8 lines, so the
  // measured scrollHeight can be set as-is. Runs on external edits too
  // (AI 优化 / 直译 / 反推 / reusing a history prompt).
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [prompt]);

  return (
    <>
      <textarea
        ref={ref}
        className="wb-bare wb-prompt"
        aria-label="提示词"
        rows={3}
        value={prompt}
        placeholder={PLACEHOLDER[mode]}
        onChange={(event) => setField("prompt", event.target.value)}
      />
      {canRevertTranslation ? (
        <div className="wb-tr-revert">
          <button
            type="button"
            className="wb-btn-ghost"
            data-tip="切回原文|换回直译前的提示词"
            onClick={restorePromptTranslation}
          >
            <Undo2 />
            <span>切回原文</span>
          </button>
          <span className="wb-tr-note">这是直译结果</span>
        </div>
      ) : null}
    </>
  );
}
