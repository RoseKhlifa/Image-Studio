import { useCallback, type RefObject } from "react";
import { clearedPromptRestoreText } from "../../lib/promptClear";
import { replaceFieldText } from "../../lib/textFieldEdit";
import { useStudioStore } from "../../state/studioStore";
import type { StudioState } from "../../state/studioStore.types";

type PromptToolState = Pick<StudioState, "isOptimizingPrompt" | "isInferringPrompt" | "isTranslatingPrompt">;

// 优化 / 直译 / 反推跑着的时候不让清空：结果回来会把输入框整个盖掉。
function promptToolBusy(state: PromptToolState): boolean {
  return state.isOptimizingPrompt || state.isInferringPrompt || state.isTranslatingPrompt;
}

// 「清空提示词 / 撤销清空」的状态和动作，几个平台的输入框共用。
// 给了 fieldRef（桌面）就先用浏览器的编辑命令改输入框：跟手动全选再删除一样，
// Ctrl+Z 还能撤回，改完焦点留在输入框里接着写。Android 不给：一点就弹出软键盘
// 太打扰，直接改 store。
export function usePromptClear(fieldRef?: RefObject<HTMLTextAreaElement | null>) {
  const hasPrompt = useStudioStore((state) => state.prompt !== "");
  const canRestore = useStudioStore(
    (state) => clearedPromptRestoreText(state.prompt, state.promptBeforeClear) !== null,
  );
  const busy = useStudioStore(promptToolBusy);

  const clear = useCallback(() => {
    const state = useStudioStore.getState();
    const before = state.prompt;
    if (!before || promptToolBusy(state)) return;
    const field = fieldRef?.current ?? null;
    if (field) replaceFieldText(field, "");
    // 浏览器那边删成了的话 prompt 已经是空的，这里只是记下原文。
    useStudioStore.getState().clearPrompt(before);
    field?.focus();
  }, [fieldRef]);

  const restore = useCallback(() => {
    const state = useStudioStore.getState();
    const text = clearedPromptRestoreText(state.prompt, state.promptBeforeClear);
    if (text === null) return;
    const field = fieldRef?.current ?? null;
    if (field) replaceFieldText(field, text);
    // 浏览器那边放回去了的话 prompt 已经是原文，这一步什么都不做。
    useStudioStore.getState().restoreClearedPrompt();
    field?.focus();
  }, [fieldRef]);

  return { hasPrompt, canRestore, busy, clear, restore };
}
