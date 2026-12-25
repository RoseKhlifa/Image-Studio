import type { Query } from "../platform/android/ui/contracts";
import type { ChatSession, HistoryItem } from "../types/domain";
import { historyWritesSettled, loadHistoryPage, type HistoryPageCursor } from "./storage";

export const CHAT_KEY = "gptcodex.android.chat.v1";
export type Metadata = { version: 1; sessions: ChatSession[]; last?: { id: string; activeAt: number } };

export function validId(id: unknown): id is string {
  return typeof id === "string" && !!id && id.trim() === id && id.length <= 256 && !/[\x00-\x1f]/.test(id);
}

export function titleFor(prompt: string) {
  return Array.from(prompt.trim().split(/[。！？!?\n]|\.(?:\s|$)/u)[0]).slice(0, 18).join("") || "新对话";
}

export function resumeId(meta: Metadata, now: number) {
  const last = meta.last;
  if (last && last.activeAt <= now && now - last.activeAt < 86400000
    && meta.sessions.some(s => s.id === last.id)) return last.id;
}

export function metadataStorage(warn: () => void) {
  let disabled = false;
  function disable() {
    disabled = true;
    warn();
  }
  return {
    read(): Metadata {
      try {
        const raw = localStorage.getItem(CHAT_KEY);
        if (raw !== null) {
          const value = JSON.parse(raw);
          if (value.version !== 1 || !Array.isArray(value.sessions)) throw Error();
          const seen = new Set<string>();
          const sessions = value.sessions.map((s: ChatSession) => {
            const { id, title, createdAt, updatedAt, coverItemId, pinned, mode } = s;
            if (!validId(id) || seen.has(id) || typeof title !== "string" || !Number.isFinite(createdAt)
              || !Number.isFinite(updatedAt)) throw Error();
            seen.add(id);
            return { id, title, createdAt, updatedAt, coverItemId: validId(coverItemId) ? coverItemId : undefined, pinned: pinned === true,
              mode: mode === "bench" ? "bench" as const : "agent" as const };
          });
          const last = value.last;
          if (last !== undefined && (!validId(last.id) || !Number.isFinite(last.activeAt))) throw Error();
          return { version: 1, sessions, last: last && { id: last.id, activeAt: last.activeAt } };
        }
      } catch { disable(); }
      return { version: 1, sessions: [] };
    },
    write(meta: Metadata) {
      if (disabled) return;
      try { localStorage.setItem(CHAT_KEY, JSON.stringify(meta)); } catch { disable(); }
    },
  };
}

type Row = Pick<HistoryItem, "id" | "sessionId" | "turnId" | "createdAt" | "prompt" | "mode"> & {
  cursor?: HistoryPageCursor | null;
};

export class SessionIndex {
  private rows = new Map<string, Row>();
  private generation = 0;
  private live = new Map<string, HistoryItem>();
  complete = false;

  merge(items: HistoryItem[], cursor?: HistoryPageCursor | null) {
    if (cursor === undefined) this.live = new Map(items.map(item => [item.id, item]));
    for (const { id, sessionId, turnId, createdAt, prompt, mode } of items) {
      if (cursor !== undefined && this.live.has(id)) continue;
      this.rows.set(id, { id, sessionId: validId(sessionId) ? sessionId : undefined, turnId, createdAt, prompt, mode, cursor });
    }
  }

  async scan(history: HistoryItem[], changed: () => void) {
    const generation = ++this.generation;
    this.complete = false;
    this.rows.clear();
    this.merge(history);
    changed();
    await Promise.resolve(); // store publishes the result just before enqueueing its write
    await historyWritesSettled();
    let cursor: HistoryPageCursor | null = null;
    do {
      if (generation !== this.generation) return;
      const page = await loadHistoryPage({ cursor, limit: 100 });
      if (generation !== this.generation) return;
      this.merge(page.items, cursor);
      cursor = page.nextCursor;
      this.complete = !cursor;
      changed();
      if (cursor) await new Promise(resolve => setTimeout(resolve, 0));
    } while (cursor);
  }

  summaries() {
    const sessions = new Map<string, { first: Row; last: Row; turns: Set<string> }>();
    for (const row of this.rows.values()) {
      if (!row.sessionId) continue;
      const pair = sessions.get(row.sessionId);
      if (!pair) sessions.set(row.sessionId, { first: row, last: row, turns: new Set([row.turnId || row.id]) });
      else {
        pair.turns.add(row.turnId || row.id);
        if (row.createdAt < pair.first.createdAt) pair.first = row;
        if (row.createdAt > pair.last.createdAt || (row.createdAt === pair.last.createdAt && row.id > pair.last.id)) pair.last = row;
      }
    }
    return sessions;
  }

  async query(q: Query): Promise<{ items: HistoryItem[]; total: number; complete: boolean }> {
    const generation = this.generation;
    const keyword = q.keyword.trim().toLowerCase();
    const rows = Array.from(this.rows.values()).filter(row =>
      (q.scope === "all" || (q.scope === "archive" ? !row.sessionId : !!row.sessionId && row.sessionId === q.sessionId))
      && (q.mode === "all" || q.mode === row.mode)
      && (q.from === undefined || row.createdAt >= q.from)
      && (q.to === undefined || row.createdAt <= q.to)
      && (!keyword || (row.prompt ?? "").toLowerCase().includes(keyword))
    ).sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
    const selected = rows.slice(q.offset, q.offset + q.limit);
    const complete = this.complete;
    const cursors = new Set(selected.map(row => row.cursor));
    const wanted = new Set(selected.map(row => row.id));
    const found = new Map<string, HistoryItem>();
    for (const cursor of cursors) {
      if (cursor === undefined) continue;
      const page = await loadHistoryPage({ cursor, limit: 100 });
      if (generation !== this.generation) return this.query(q);
      for (const item of page.items) if (wanted.has(item.id)) found.set(item.id, item);
    }
    const items = selected.flatMap(row => this.live.get(row.id) ?? found.get(row.id) ?? []);
    return { items, total: rows.length, complete };
  }
}
