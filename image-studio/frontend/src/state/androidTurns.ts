import type { Turn } from "../platform/android/ui/contracts";
import type { HistoryItem } from "../types/domain";

export function mergeTurns(sessionId: string, history: HistoryItem[], live: Iterable<Turn>): Turn[] {
  const turns = new Map<string, Turn>();
  const seen = new Set<string>();
  for (const turn of live) {
    if (turn.sessionId !== sessionId) continue;
    const results = turn.status === "running" ? turn.results : turn.results.filter(item => !item.id.startsWith("preview-"));
    const unique = results.filter(item => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
    turns.set(turn.id, { ...turn, results: unique });
  }
  for (const item of history) {
    if (item.sessionId !== sessionId || seen.has(item.id)) continue;
    seen.add(item.id);
    const id = typeof item.turnId === "string" && item.turnId.trim() || item.id;
    const turn: Turn = turns.get(id) ?? {
      id, sessionId, at: item.createdAt, prompt: item.prompt, status: "done", results: [], failures: {},
      ...(item.userText ? { userText: item.userText } : {}), ...(item.agent ? { agent: item.agent } : {}),
    };
    turn.results.push(item);
    turns.set(id, turn);
  }
  for (const turn of turns.values()) {
    if (turn.results.length && turn.status !== "running") {
      turn.at = turn.results.reduce((at, item) => Math.min(at, item.createdAt), Infinity);
    }
    turn.results.sort((a, b) => (a.batchIndex ?? 0) - (b.batchIndex ?? 0)
      || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }
  return [...turns.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}
