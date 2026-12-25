import type { HistoryItem } from "../types/domain";
import type { Chat, SendIntent } from "../platform/android/ui/contracts";
import { appendSourceImages } from "./studioStore.images";
import { useStudioStore as store } from "./studioStore";
import { genId } from "./studioStore.shared";
import type { ChatRun, StudioState, SubmitRunOptions } from "./studioStore.types";
import { captureSubmitInput, type SubmitInput } from "./submitInput";
import { resolveHistoryReferenceSources } from "./historyReferenceSources";

const creativeKeys = [
  "prompt", "negativePrompt", "styleTag", "editKeep", "annotations", "sources",
  "maskDataURL", "maskTargetPath", "strokes", "size", "quality", "outputFormat",
  "frameCount", "frameDurationMs", "seed", "background", "outputCompression",
  "inputFidelity", "imageStyle", "moderation", "batchCount", "partialImages",
  "editAutoAspectResolution", "loopGeneration",
] as const;

export function retryDraft(input: SubmitInput) {
  const fields = Object.fromEntries(creativeKeys.map(key => [key, input[key]])) as Pick<SubmitInput, typeof creativeKeys[number]>;
  return { ...fields, currentImage: input.annotations.length ? input.currentImage : null };
}
export type Draft = ReturnType<typeof retryDraft> & { intent?: SendIntent };

export function hasEdits(state: StudioState) {
  return !!(state.maskDataURL || state.strokes.length || state.annotations.length);
}

export function captureChat(state: StudioState, saved?: Draft) {
  const { intent: _intent, ...draft } = saved ?? {};
  const input = { ...captureSubmitInput(state), ...draft };
  const first = input.sources[0];
  input.mode = first ? "edit" : "generate";
  input.editSourceMode = "manual";
  if ((input.maskDataURL || input.strokes.length) && (!first || input.maskTargetPath !== first.path)
    || input.annotations.length && (!first || input.currentImage?.savedPath !== first.path)) {
    throw Error("请把蒙版或标注对应的图片放在第一张，或先清除编辑内容");
  }
  if (!first) input.currentImage = null;
  return input;
}

type Controller = {
  chat: () => Chat;
  lock: (busy: boolean) => void;
  start: (run: ChatRun, draft: Draft, workspace: string) => void;
  retry: (id: string) => Draft | undefined;
  cancelling: (workspace: string) => void;
};

export function chatActions(controller: Controller) {
  const warn = (message: string) => store.getState().pushToast(message, "warn");
  const blocked = () => {
    const chat = controller.chat();
    return !chat.ready || chat.busy || chat.running.has(chat.current) || store.getState().isRunning;
  };

  async function send(retryId?: string, item?: HistoryItem, intent?: SendIntent) {
    if (blocked()) return;
    controller.lock(true);
    let release: (() => void) | undefined;
    let locked = true;
    function unlock() {
      release?.();
      if (locked) controller.lock(false);
      locked = false;
    }
    try {
      const state = store.getState();
      const workspaceId = state.activeWorkspaceId;
      const sessionId = controller.chat().current;
      const draft = retryId ? controller.retry(retryId) : undefined;
      if (retryId && !draft) return warn("找不到这次的参数，请重新发送");
      // A retry repeats what the agent understood instead of asking it again.
      intent ??= draft?.intent;
      if (item && hasEdits(state)) return warn("请先完成或清除画布上的编辑");
      const captured = item ? undefined : captureChat(state, draft);
      // The agent rewrote the user's words into a full prompt; the turn and the
      // history keep the original so the conversation reads the way it was said.
      const input = captured && intent ? { ...captured, prompt: intent.prompt } : captured;
      const parentItemId = item ? (item.mode === "edit" ? item.parentItemId : undefined) : input?.sources[0]?.originHistoryId;
      const chat: ChatRun = { sessionId, turnId: genId(), ...(parentItemId ? { parentItemId } : {}),
        ...(intent ? { userText: intent.userText, agent: intent.agent } : {}) };
      const run: SubmitRunOptions = {
        workspaceId, chat,
        onStarted() {
          controller.start(chat, { ...retryDraft(input ?? captureChat(store.getState())), ...(intent ? { intent } : {}) }, workspaceId);
          // Like any chat, the message leaves the box once it is sent. The turn
          // keeps its own copy for retries; prompt history still records it.
          if (!item && !retryId && store.getState().activeWorkspaceId === workspaceId) {
            store.getState().setField("prompt", "");
          }
          // The store calls onStarted immediately before publishing both run mirrors.
          release = store.subscribe(next => {
            if (next.runSlots[workspaceId] !== state.runSlots[workspaceId]
              && next.workspaces.some(w => w.id === workspaceId && w.jobsTotal)) unlock();
          });
        },
      };
      if (draft && input) {
        const missing = input.sources.filter(s => !s.imageB64 && !s.imageBlob);
        if (missing.length && (await resolveHistoryReferenceSources(missing.map(s => s.path))).length !== missing.length) {
          return warn("原来的参考图不可用，请重新添加");
        }
      }
      if (store.getState().activeWorkspaceId !== workspaceId) return warn("对话已切换，请重新发送");
      if (item) await state.regenerateFromHistory(item, run);
      else await state.submit({ ...run, input });
    } catch (error) {
      warn(error instanceof Error ? error.message : String(error));
    } finally { unlock(); }
  }

  return {
    send: (intent?: SendIntent) => send(undefined, undefined, intent),
    retry: (id: string) => send(id),
    rerun: (item: HistoryItem) => send(undefined, item),
    append(images) {
      if (blocked() || !images.length) return;
      void appendSourceImages(store, images, store.getState().activeWorkspaceId);
    },
    async attach(item) {
      if (blocked()) return false;
      const state = store.getState();
      if (hasEdits(state)) {
        warn("请先完成或清除画布上的编辑");
        return false;
      }
      controller.lock(true);
      try {
        await state.reuseAsSource(item, item.id);
        const { sources, currentImage, errorMessage } = store.getState();
        const index = sources.findIndex(s => s.originHistoryId === item.id && s.path === currentImage?.savedPath);
        if (index < 0 || currentImage?.id !== item.id) {
          // reuseAsSource reports into errorMessage, which the chat composer does
          // not show as a turn. Tell the user here and keep the composer clean.
          if (errorMessage) {
            store.setState({ errorMessage: null });
            warn(errorMessage.replace(/^源图准备失败[:：]\s*/, "") || "这张图暂时没法接着改");
          }
          return false;
        }
        if (index) state.reorderSources(index, 0);
        return store.getState().sources[0]?.originHistoryId === item.id;
      } finally { controller.lock(false); }
    },
    async cancel() {
      const state = store.getState();
      if (controller.chat().busy || !controller.chat().running.has(controller.chat().current)) return;
      controller.lock(true);
      controller.cancelling(state.activeWorkspaceId);
      try { await state.cancel(); } finally { controller.lock(false); }
    },
  } satisfies Pick<Chat, "send" | "retry" | "rerun" | "append" | "attach" | "cancel">;
}
