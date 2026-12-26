// 生成队列：出图中把这一刻的输入拍成快照排进队列，上一轮结束后自动接着跑。
//
// 规则：
//  - 按工作区分。只跑当前工作区的队列；切到别的工作区不会去启动那个工作区的
//    队列，切回来才接着跑（切回来时如果它没在跑、也没暂停，就起下一项）。
//  - 上一轮有任务失败，或者用户点了停止，队列就停住，显示「队列已暂停」，
//    可以继续或清空。成功就接着跑下一项。
//  - 最多 10 项，只在本次运行内有效，不落盘。
//  - 轮到某一项时才展开提示词变量；要先问一句的（变量张数多，以后还有花费
//    上限）在加入队列时就问完了，轮到时不再问——用户可能已经走开了。

import { parsePromptVariants, promptVariantConflictReason, promptVariantLimitReason } from "../lib/promptVariants";
import { genId } from "./studioStore.shared";
import {
  batchConflictReason,
  batchProcessEnabledFor,
  captureSubmitInput,
  confirmPlannedRun,
  loopEnabledFor,
  plannedRunImageCount,
  type SubmitInput,
} from "./submitInput";
import type { StudioState } from "./studioStore.types";
import { normalizeBatchCount } from "./workspaceRuntime";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

export const RUN_QUEUE_MAX = 10;
// 列表里每项显示提示词的前多少字。
export const RUN_QUEUE_PROMPT_PREVIEW = 30;

export type RunQueueItem = {
  id: string;
  workspaceId: string;
  // 入队那一刻的全部输入。轮到它时按这份出图，不看输入框当时的内容。
  input: SubmitInput;
  // 列表上显示用，入队时就定下来。
  promptPreview: string;
  imageCount: number;
};

export type RunQueueFields = {
  runQueue: RunQueueItem[];
  // 哪些工作区的队列停住了。只在暂停时记一项，队列空了就清掉。
  runQueuePaused: Record<string, boolean>;
};

export type RunQueueActions = {
  // 把当前输入排进队列。成功返回 true；被拦下或用户取消确认返回 false。
  enqueueRun: () => Promise<boolean>;
  removeQueuedRun: (id: string) => void;
  clearRunQueue: () => void;
  resumeRunQueue: () => void;
};

export type RunQueueState = RunQueueFields & RunQueueActions;

export function initialRunQueueState(): RunQueueFields {
  return { runQueue: [], runQueuePaused: {} };
}

/** 某个工作区排着的项目，按入队顺序。 */
export function queuedRunsFor(queue: readonly RunQueueItem[], workspaceId: string): RunQueueItem[] {
  return queue.filter((item) => item.workspaceId === workspaceId);
}

export function runQueuePromptPreview(prompt: string): string {
  // 换行在一行里看不出来，并成空格。
  const text = String(prompt ?? "").replace(/\s+/g, " ").trim();
  const head = [...text].slice(0, RUN_QUEUE_PROMPT_PREVIEW).join("");
  return head.length < [...text].length ? `${head}…` : head;
}

/** 加入队列前就能看出发不出去的情况；能排就返回 null。 */
export function enqueueBlockReason(input: SubmitInput): string | null {
  if (!input.prompt.trim()) return "请先写提示词，再加入队列。";
  const batchConflict = batchConflictReason(input);
  if (batchConflict) return batchConflict;
  const plan = parsePromptVariants(input.prompt);
  const limit = promptVariantLimitReason(plan, normalizeBatchCount(input.batchCount));
  if (limit) return limit;
  if (plan.hasVariants) {
    const conflict = promptVariantConflictReason({
      compare: input.compareEnabled,
      loop: loopEnabledFor(input),
      batchProcess: batchProcessEnabledFor(input),
    });
    if (conflict) return conflict;
  }
  return null;
}

export type RunQueueModule = RunQueueActions & {
  // cancel 里用：用户停止这一轮，队列跟着停住。
  pauseRunQueue: (workspaceId?: string) => void;
  // 挂到 store 的订阅上：一轮跑完就接着跑下一项。
  watchRunState: (state: StudioState, previous: StudioState) => void;
  // 切工作区时调一下：切回来接着跑它自己的队列。
  nudgeRunQueue: () => void;
  // 关掉一个工作区时把它排着的项目丢掉。
  dropWorkspaceQueue: (workspaceId: string) => void;
};

export function createRunQueueModule(store: StateAdapter): RunQueueModule {
  let pumpScheduled = false;
  // 正在起跑队列里的一项。submit 起跑前可能要等读备用渠道的 Key、画蒙版，
  // 这期间别再起一次，否则同一项会发两遍。
  let pumping = false;

  const isPaused = (state: StudioState, workspaceId: string): boolean =>
    state.runQueuePaused[workspaceId] === true;

  function setPaused(workspaceId: string, paused: boolean): void {
    const current = store.getState().runQueuePaused;
    if ((current[workspaceId] === true) === paused) return;
    const next = { ...current };
    if (paused) next[workspaceId] = true;
    else delete next[workspaceId];
    store.setState({ runQueuePaused: next });
  }

  // 队列空了就别留着「已暂停」，否则下次加入队列会莫名其妙不动。
  function dropPausedIfEmpty(workspaceId: string): void {
    if (queuedRunsFor(store.getState().runQueue, workspaceId).length > 0) return;
    setPaused(workspaceId, false);
  }

  async function pump(): Promise<void> {
    if (pumping) return;
    const state = store.getState();
    const workspaceId = state.activeWorkspaceId;
    if (state.isRunning || isPaused(state, workspaceId)) return;
    const next = queuedRunsFor(state.runQueue, workspaceId)[0];
    if (!next) return;
    pumping = true;
    let started = false;
    try {
      // 真正起跑那一刻才把它从队列里拿掉：起跑前被用户手动出图抢了先，这一项
      // 还留在队首，等那一轮跑完再轮到它。
      await store.getState().submit({
        input: next.input,
        skipConfirm: true,
        onStarted: () => {
          started = true;
          store.setState((current) => ({ runQueue: current.runQueue.filter((item) => item.id !== next.id) }));
        },
      });
    } finally {
      pumping = false;
    }
    if (started || store.getState().isRunning) return;
    // 一张都没发出去（比如快照里的渠道后来被删了）：这一项留在队首，队列
    // 停住，错误提示照常显示；用户处理完点「继续」还能接着跑。
    setPaused(workspaceId, true);
  }

  function schedulePump(): void {
    if (pumpScheduled) return;
    pumpScheduled = true;
    // 从 store 的订阅里出来再跑，别在一次 setState 中间又 setState。
    void Promise.resolve().then(() => {
      pumpScheduled = false;
      void pump();
    });
  }

  return {
    async enqueueRun() {
      const state = store.getState();
      const workspaceId = state.activeWorkspaceId;
      const queued = queuedRunsFor(state.runQueue, workspaceId);
      if (queued.length >= RUN_QUEUE_MAX) {
        state.pushToast(`队列最多 ${RUN_QUEUE_MAX} 项，等几张出完或先删掉几项。`, "warn", 6000);
        return false;
      }
      const input = captureSubmitInput(state);
      const blocked = enqueueBlockReason(input);
      if (blocked) {
        state.pushToast(blocked, "warn", 8000);
        return false;
      }
      const imageCount = plannedRunImageCount(input);
      // 要问的话现在问：轮到它时用户可能不在电脑前。
      if (!await confirmPlannedRun(input, imageCount)) return false;
      const item: RunQueueItem = {
        id: genId(),
        workspaceId,
        input,
        promptPreview: runQueuePromptPreview(input.prompt),
        imageCount,
      };
      // 蒙版和标注跟着快照走了，画布上按 submit 开跑时的样子清掉；提示词和
      // 源图留在输入框里，方便接着改下一张。
      const current = store.getState();
      const clearTool = current.tool === "mask" || current.tool === "annotate";
      store.setState({
        runQueue: [...current.runQueue, item],
        annotations: [],
        strokes: [],
        maskDataURL: null,
        maskTargetPath: null,
        ...(clearTool ? { tool: "pan" as StudioState["tool"] } : {}),
      });
      store.getState().pushToast(`已加入队列 · 第 ${queued.length + 1} 项 · ${imageCount} 张`, "success", 4000);
      schedulePump();
      return true;
    },

    removeQueuedRun(id) {
      const state = store.getState();
      const target = state.runQueue.find((item) => item.id === id);
      if (!target) return;
      store.setState({ runQueue: state.runQueue.filter((item) => item.id !== id) });
      dropPausedIfEmpty(target.workspaceId);
    },

    clearRunQueue() {
      const state = store.getState();
      const workspaceId = state.activeWorkspaceId;
      if (queuedRunsFor(state.runQueue, workspaceId).length === 0) return;
      store.setState({ runQueue: state.runQueue.filter((item) => item.workspaceId !== workspaceId) });
      setPaused(workspaceId, false);
    },

    resumeRunQueue() {
      setPaused(store.getState().activeWorkspaceId, false);
      schedulePump();
    },

    pauseRunQueue(workspaceId) {
      const state = store.getState();
      const id = workspaceId ?? state.activeWorkspaceId;
      // 没有排队的项目就不留标记。
      if (queuedRunsFor(state.runQueue, id).length === 0) return;
      setPaused(id, true);
    },

    watchRunState(state, previous) {
      if (state.runQueue.length === 0) return;
      // 只认「正在出图 → 跑完了」这一下。
      if (!previous.isRunning || state.isRunning) return;
      const workspaceId = state.activeWorkspaceId;
      // 切工作区也会让 isRunning 变（切到的那个没在跑），那不算一轮结束。
      if (previous.activeWorkspaceId !== workspaceId) return;
      if (isPaused(state, workspaceId)) return;
      // 这一轮有任务失败就停住。主动取消在 cancel 里已经暂停过了，这里的
      // failures 是空的（取消不算失败），所以不会把取消当成功继续跑。
      const failures = state.runSlots[workspaceId]?.failures;
      if (failures && Object.keys(failures).length > 0) {
        setPaused(workspaceId, true);
        return;
      }
      schedulePump();
    },

    nudgeRunQueue() {
      schedulePump();
    },

    dropWorkspaceQueue(workspaceId) {
      const state = store.getState();
      if (queuedRunsFor(state.runQueue, workspaceId).length === 0) {
        setPaused(workspaceId, false);
        return;
      }
      store.setState({ runQueue: state.runQueue.filter((item) => item.workspaceId !== workspaceId) });
      setPaused(workspaceId, false);
    },
  };
}
