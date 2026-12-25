import { create } from "zustand";
import type { Chat, Turn } from "../platform/android/ui/contracts";
import type { HistoryItem, SessionMode } from "../types/domain";
import { metadataStorage, resumeId, SessionIndex, titleFor, type Metadata } from "../lib/androidSessionIndex";
import { useStudioStore as store } from "./studioStore";
import { genId } from "./studioStore.shared";
import type { StudioState } from "./studioStore.types";
import { workspaceRuntimeFromState } from "./workspaceRuntime";
import { chatActions, type Draft } from "./androidChatActions";
import { mergeTurns } from "./androidTurns";

function canvas(state: StudioState) {
  const { currentImage, maskDataURL, maskTargetPath, strokes, annotations, selectedAnnotationId,
    undoStack, redoStack, tool, maskOpacity, maskVisible } = state;
  return { currentImage, maskDataURL, maskTargetPath, strokes, annotations, selectedAnnotationId,
    undoStack, redoStack, tool, maskOpacity, maskVisible };
}

const MODE_KEY = "gptcodex.android.mode";
function readMode(): SessionMode {
  try { return localStorage.getItem(MODE_KEY) === "bench" ? "bench" : "agent"; } catch { return "agent"; }
}

export const useSessions = create<Chat>((set, get) => {
  const index = new SessionIndex();
  const storage = metadataStorage(() => store.getState().pushToast("对话列表暂时只能保存在本次使用中", "warn"));
  let meta: Metadata;
  const workspaces = new Map<string, string>();
  const sessions = new Map<string, string>();
  const canvases = new Map<string, ReturnType<typeof canvas>>();
  const reconstructed = new Set<string>();
  const live = new Map<string, Turn>();
  const running = new Map<string, Turn>();
  const cancelled = new Set<string>();
  const retries = new Map<string, Draft>();
  let details: HistoryItem[] = [];
  let generation = 0;
  let switching = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function save() {
    clearTimeout(timer);
    timer = undefined;
    storage.write(meta);
  }
  function touch(defer = false) {
    meta.last = { id: get().current, activeAt: Date.now() };
    if (!defer) save();
    else timer ??= setTimeout(save, 500);
  }
  function publish() {
    const sorted = [...meta.sessions].sort((a,b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
    set({ sessions: sorted, revision: get().revision + 1 });
    save();
  }
  function render() {
    set({
      turns: mergeTurns(get().current, details, live.values()),
      running: new Set([...running.values()].map(t => t.sessionId)),
    });
  }
  function loadTurns() {
    const token = ++generation;
    const sessionId = get().current;
    void index.query({ scope: "session", sessionId, mode: "all", keyword: "", offset: 0, limit: Infinity })
      .then(({ items }) => {
        if (token !== generation) return;
        details = items;
        render();
      }).catch(scanError);
  }
  function scanError() {
    store.getState().pushToast("部分作品暂时无法读取", "warn");
  }
  function drop(id: string) {
    const workspace = workspaces.get(id);
    if (workspace && workspace !== store.getState().activeWorkspaceId && !running.has(workspace)) {
      store.getState().closeWorkspace(workspace);
      sessions.delete(workspace);
      workspaces.delete(id);
      canvases.delete(workspace);
    }
    meta.sessions = meta.sessions.filter(s => s.id !== id);
    for (const [key, turn] of live) if (turn.sessionId === id) {
      live.delete(key);
      retries.delete(key);
    }
  }
  function hasDraft(id: string) {
    const state = store.getState();
    const workspace = workspaces.get(id);
    if (!workspace) return false;
    const w = state.activeWorkspaceId === workspace ? state : state.workspaces.find(w => w.id === workspace);
    const edits = state.activeWorkspaceId === workspace ? state : canvases.get(workspace);
    return !!(running.has(workspace) || w?.prompt.trim() || w?.negativePrompt.trim() || w?.sources.length
      || edits?.maskDataURL || edits?.annotations.length || edits?.strokes.length);
  }
  function reconcile() {
    const summary = index.summaries();
    if (index.complete) {
      for (const [id, turn] of live) {
        if ((turn.status === "done" || turn.status === "partial") && !summary.get(turn.sessionId)?.turns.has(id)) {
          live.delete(id);
          retries.delete(id);
        }
      }
    }
    const known = new Map(meta.sessions.map(s => [s.id, s]));
    for (const [id, { first, last }] of summary) {
      let session = known.get(id);
      if (!session) {
        session = { id, title: titleFor(first.prompt ?? ""), createdAt: first.createdAt, updatedAt: last.createdAt };
        reconstructed.add(id);
        meta.sessions.push(session);
      }
      if (reconstructed.has(id)) {
        session.title = titleFor(first.prompt ?? "");
        session.createdAt = first.createdAt;
        if (index.complete) reconstructed.delete(id);
      }
      if (index.complete || !session.coverItemId || last.createdAt >= session.updatedAt) session.coverItemId = last.id;
      session.updatedAt = Math.max(session.updatedAt, last.createdAt);
    }
    if (index.complete) {
      for (const session of [...meta.sessions]) {
        if (summary.has(session.id)) continue;
        if (session.id !== get().current && !hasDraft(session.id)
          && ![...live.values()].some(t => t.sessionId === session.id)) drop(session.id);
        else if (session.coverItemId) {
          delete session.coverItemId;
          if (!hasDraft(session.id)) session.title = "新对话";
        }
      }
    }
    publish();
    loadTurns();
  }
  let rescan: ReturnType<typeof setTimeout> | undefined;
  function scan(kind?: "delete" | "clear" | "import") {
    clearTimeout(rescan);
    if (kind === "clear") {
      for (const [id, turn] of live) if (turn.status !== "running") {
        live.delete(id);
        retries.delete(id);
      }
      for (const session of meta.sessions) {
        session.title = "新对话";
        delete session.pinned;
        delete session.coverItemId;
      }
      canvases.clear();
    }
    if (kind === "delete" || kind === "clear") {
      details = [];
      render();
    }
    let initial = true;
    void index.scan(store.getState().history, () => {
      // Keep bootstrap results visible. Avoid rereading the entire open conversation
      // after every 100 records when scanning a large library.
      if (index.complete || (initial && (!get().ready || kind))) reconcile();
      else if (initial) set({ revision: get().revision + 1 });
      initial = false;
    }).catch(scanError);
  }

  async function activate(id?: string) {
    if (get().busy || switching || (id && !meta.sessions.some(s => s.id === id))) return false;
    const before = store.getState();
    const old = get().current;
    const unused = !!old && !hasDraft(old) && !meta.sessions.find(s => s.id === old)?.coverItemId
      && ![...live.values()].some(t => t.sessionId === old);
    if (!id && unused) {
      const session = meta.sessions.find(s => s.id === old);
      if (session) session.mode = get().mode;
      id = old;
    }
    if (id && old === id) { touch(); publish(); return true; }
    switching = true;
    try {
      const now = Date.now();
      if (!id) {
        id = genId();
        meta.sessions.push({ id, title: "新对话", createdAt: now, updatedAt: now, mode: get().mode });
      }
      if (old) {
        canvases.set(before.activeWorkspaceId, canvas(before));
        const target = workspaces.get(id);
        if (target) before.switchWorkspace(target);
        else before.newWorkspace();
      }
      const state = store.getState();
      const workspace = state.activeWorkspaceId;
      sessions.set(workspace, id);
      workspaces.set(id, workspace);
      const saved = canvases.get(workspace);
      if (saved && !state.streamPreview && (!state.currentImage || (state.currentImage.id === saved.currentImage?.id
        && state.currentImage.savedPath === saved.currentImage?.savedPath))
        && (!saved.maskTargetPath || saved.maskTargetPath === state.sources[0]?.path || saved.maskTargetPath === saved.currentImage?.savedPath)) {
        store.setState(saved);
      }
      set({ current: id, turns: [] });
      if (unused) drop(old);
      details = [];
      touch();
      publish();
      render();
      loadTurns();
      return true;
    } finally { switching = false; }
  }

  // A result and its counter update are two synchronous store patches.
  // Read them together after the event handler returns.
  let scheduled = false;
  function observeRuns() {
    scheduled = false;
    const state = store.getState();
    for (const [workspace, turn] of running) {
      const runtime = workspaceRuntimeFromState(state, workspace);
      const failures = { ...turn.failures, ...state.runSlots[workspace]?.failures };
      const next = { ...turn, failures, error: runtime.errorMessage ?? undefined, rawPath: runtime.errorRawPath ?? undefined };
      if (runtime.isRunning) running.set(workspace, next);
      else {
        running.delete(workspace);
        const count = state.history.filter(i => i.sessionId === turn.sessionId && i.turnId === turn.id).length;
        next.status = cancelled.delete(workspace) ? "cancelled" : !count ? "failed"
          : Object.keys(failures).length || runtime.jobsCompleted > count ? "partial" : "done";
        if (next.status === "done") retries.delete(turn.id);
      }
      live.set(turn.id, next);
    }
    render();
  }
  function changed(state: StudioState, prev: StudioState) {
    if (state.history !== prev.history) {
      for (const [workspace, saved] of canvases) {
        const id = sessions.get(workspace);
        const latest = state.history.find(item => item.sessionId === id);
        if (latest && latest !== prev.history.find(item => item.sessionId === id)
          && latest.turnId && running.get(workspace)?.id === latest.turnId) canvases.delete(workspace);
        else if (saved.currentImage && prev.history.some(i => i.id === saved.currentImage?.id)
          && !state.history.some(i => i.id === saved.currentImage?.id)) canvases.delete(workspace);
      }
      index.merge(state.history);
      reconcile();
      clearTimeout(rescan);
      rescan = setTimeout(scan, 200);
    }
    if (!switching && state.mode !== prev.mode) {
      // Applying history parameters may have copied the mode of an unrelated image.
      const mode = state.sources.length ? "edit" : "generate";
      if (mode !== state.mode) store.setState({ mode });
    }
    if (!switching && state.history === prev.history && (state.prompt !== prev.prompt
      || state.negativePrompt !== prev.negativePrompt || state.size !== prev.size || state.quality !== prev.quality
      || state.sources !== prev.sources || state.maskDataURL !== prev.maskDataURL
      || state.annotations !== prev.annotations || state.strokes !== prev.strokes)) touch(true);
    // Running and BenchStage subscribe directly to previews and progress.
    // Only changes to the persisted turn outcome need a session-wide update.
    if (running.size && !scheduled && [...running.keys()].some(workspace => {
      const before = workspaceRuntimeFromState(prev, workspace);
      const after = workspaceRuntimeFromState(state, workspace);
      return before.isRunning !== after.isRunning
        || before.errorMessage !== after.errorMessage || before.errorRawPath !== after.errorRawPath
        || prev.runSlots[workspace]?.failures !== state.runSlots[workspace]?.failures;
    })) {
      scheduled = true;
      queueMicrotask(observeRuns);
    }
  }

  const actions = chatActions({
    chat: get,
    lock: busy => set({ busy }),
    retry: id => live.get(id)?.sessionId === get().current ? retries.get(id) : undefined,
    cancelling: workspace => cancelled.add(workspace),
    start(run, draft, workspace) {
      const turn: Turn = { id: run.turnId, sessionId: run.sessionId, prompt: draft.prompt,
        at: Date.now(), status: "running", results: [], failures: {},
        ...(run.userText ? { userText: run.userText } : {}), ...(run.agent ? { agent: run.agent } : {}) };
      const session = meta.sessions.find(s => s.id === turn.sessionId)!;
      if (!session.coverItemId && session.title === "新对话") session.title = titleFor(turn.userText || turn.prompt);
      session.updatedAt = turn.at;
      live.set(turn.id, turn);
      running.set(workspace, turn);
      retries.set(turn.id, draft);
      touch();
      publish();
      render();
    },
  });

  return {
    ready: false, busy: false, current: "", sessions: [], turns: [], running: new Set(), revision: 0,
    mode: readMode(),
    setMode(mode) {
      if (mode === get().mode) return;
      try { localStorage.setItem(MODE_KEY, mode); } catch { /* the choice just won't survive a restart */ }
      set({ mode });
    },
    currentMode: () => meta?.sessions.find(s => s.id === get().current)?.mode ?? "agent",
    async init() {
      if (get().ready || switching) return;
      meta = storage.read();
      await activate(resumeId(meta, Date.now()));
      store.setState({ onHistoryChanged: scan });
      store.subscribe(changed);
      document.addEventListener?.("visibilitychange", () => document.visibilityState === "visible" ? touch() : save());
      scan();
      set({ ready: true });
    },
    activate,
    rename(id, title) {
      const session = meta.sessions.find(s => s.id === id);
      if (!session || !title.trim()) return;
      reconstructed.delete(id);
      session.title = title.trim();
      session.updatedAt = Date.now();
      publish();
    },
    pin(id, value) {
      const session = meta.sessions.find(s => s.id === id);
      if (!session) return;
      session.pinned = value;
      publish();
    },
    query: q => index.query({ ...q, sessionId: q.sessionId ?? get().current }),
    ...actions,
  };
});
