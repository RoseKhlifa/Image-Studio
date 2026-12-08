import { useCallback, useEffect, useState } from "react";
import { GetAppReleaseHistory } from "../../platform/runtime/host";
import { createReleaseHistoryCache } from "../../lib/releaseHistory";
import type { AppReleaseHistory } from "../../types/domain";

// 更新窗口和版本历史窗口共用一份缓存。
const releaseHistoryCache = createReleaseHistoryCache(GetAppReleaseHistory);

export type ReleaseHistoryState = {
  status: "idle" | "loading" | "ready" | "error";
  history: AppReleaseHistory | null;
  error: string;
  retry: () => void;
};

// enabled 为 false 时不发请求（比如宿主读不了版本历史）。
export function useReleaseHistory(enabled: boolean): ReleaseHistoryState {
  const [state, setState] = useState<Omit<ReleaseHistoryState, "retry">>(() => {
    const cached = enabled ? releaseHistoryCache.peek() : null;
    return cached ? { status: "ready", history: cached, error: "" } : { status: enabled ? "loading" : "idle", history: null, error: "" };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const cached = attempt === 0 ? releaseHistoryCache.peek() : null;
    if (cached) {
      setState({ status: "ready", history: cached, error: "" });
      return;
    }
    setState((previous) => ({ ...previous, status: "loading", error: "" }));
    releaseHistoryCache.get(attempt > 0).then(
      (history) => {
        if (alive) setState({ status: "ready", history, error: "" });
      },
      (error: unknown) => {
        if (alive) setState({ status: "error", history: null, error: errorMessage(error) });
      },
    );
    return () => {
      alive = false;
    };
  }, [enabled, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...state, retry };
}

function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error && error.message) return error.message;
  return "无法获取版本历史";
}
