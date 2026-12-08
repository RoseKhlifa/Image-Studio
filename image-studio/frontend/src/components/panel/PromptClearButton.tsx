import type { RefObject } from "react";
import { Undo2, X } from "lucide-react";
import { vibrateForPlatform } from "../../platform/android/bridge";
import { usePromptClear } from "./usePromptClear";
import "./promptClear.css";

// 提示词标题行里、字数旁边的小按钮（Android 和旧版桌面界面）：有字时是「清空」，
// 刚清空、输入框还空着时换成「撤销」。不另占一行。fieldRef 只有桌面给，见
// usePromptClear。
export function PromptClearButton({ fieldRef }: { fieldRef?: RefObject<HTMLTextAreaElement | null> }) {
  const { hasPrompt, canRestore, busy, clear, restore } = usePromptClear(fieldRef);
  if (hasPrompt) {
    return (
      <button
        type="button"
        className="prompt-clear-btn"
        aria-label="清空提示词"
        title="清空提示词（清空后还能撤销）"
        disabled={busy}
        onClick={() => {
          vibrateForPlatform(8);
          clear();
        }}
      >
        <X aria-hidden="true" />
      </button>
    );
  }
  if (!canRestore) return null;
  return (
    <button
      type="button"
      className="prompt-clear-btn is-undo"
      title="放回刚才清空的提示词"
      onClick={() => {
        vibrateForPlatform(8);
        restore();
      }}
    >
      <Undo2 aria-hidden="true" />
      <span>撤销</span>
    </button>
  );
}
