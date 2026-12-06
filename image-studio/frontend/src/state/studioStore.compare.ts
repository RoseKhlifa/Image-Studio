import { COMPARE_PROFILE_IDS_KEY, normalizeCompareProfileIds } from "../lib/compareRun";
import type { StudioState } from "./studioStore.types";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

// 对比出图：同一个提示词同时发给几个生图渠道，画布按上游分格出图。
// 勾选的渠道存在 localStorage（gptcodex.* 会跟着设置同步进本地数据库），下次启动还在；
// 开关只管这一次运行：对比按渠道数成倍花钱，忘了关的话下次打开不该接着成倍花。
export type CompareFields = {
  compareEnabled: boolean;
  compareProfileIds: string[];
};

export type CompareActions = {
  setCompareEnabled: (on: boolean) => void;
  setCompareProfileIds: (ids: string[]) => void;
};

export type CompareState = CompareFields & CompareActions;

function readStoredIds(): string[] {
  try {
    const text = typeof localStorage !== "undefined" ? localStorage.getItem(COMPARE_PROFILE_IDS_KEY) : null;
    return text ? normalizeCompareProfileIds(JSON.parse(text)) : [];
  } catch {
    return [];
  }
}

function writeStoredIds(ids: string[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (ids.length > 0) localStorage.setItem(COMPARE_PROFILE_IDS_KEY, JSON.stringify(ids));
    else localStorage.removeItem(COMPARE_PROFILE_IDS_KEY);
  } catch {
    // 存不进去只影响下次启动，这次照常用。
  }
}

export function initialCompareState(): CompareFields {
  return { compareEnabled: false, compareProfileIds: readStoredIds() };
}

export function createCompareActions(store: StateAdapter): CompareActions {
  return {
    setCompareEnabled(on) {
      store.setState({ compareEnabled: on });
    },
    setCompareProfileIds(ids) {
      const clean = normalizeCompareProfileIds(ids);
      store.setState({ compareProfileIds: clean });
      writeStoredIds(clean);
    },
  };
}
