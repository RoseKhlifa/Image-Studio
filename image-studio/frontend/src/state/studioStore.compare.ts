import {
  COMPARE_ENABLED_KEY,
  COMPARE_PROFILE_IDS_KEY,
  normalizeCompareProfileIds,
} from "../lib/compareRun";
import type { StudioState } from "./studioStore.types";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

// 对比出图：同一个提示词同时发给几个生图渠道，画布按上游分格出图。
// 开关和勾选的渠道存在 localStorage（gptcodex.* 会跟着设置同步进本地数据库），下次启动还在。
export type CompareFields = {
  compareEnabled: boolean;
  compareProfileIds: string[];
};

export type CompareActions = {
  setCompareEnabled: (on: boolean) => void;
  setCompareProfileIds: (ids: string[]) => void;
};

export type CompareState = CompareFields & CompareActions;

function readStored(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // 存不进去只影响下次启动，这次照常用。
  }
}

function readStoredIds(): string[] {
  const text = readStored(COMPARE_PROFILE_IDS_KEY);
  if (!text) return [];
  try {
    return normalizeCompareProfileIds(JSON.parse(text));
  } catch {
    return [];
  }
}

export function initialCompareState(): CompareFields {
  return {
    compareEnabled: readStored(COMPARE_ENABLED_KEY) === "1",
    compareProfileIds: readStoredIds(),
  };
}

export function createCompareActions(store: StateAdapter): CompareActions {
  return {
    setCompareEnabled(on) {
      store.setState({ compareEnabled: on });
      writeStored(COMPARE_ENABLED_KEY, on ? "1" : null);
    },
    setCompareProfileIds(ids) {
      const clean = normalizeCompareProfileIds(ids);
      store.setState({ compareProfileIds: clean });
      writeStored(COMPARE_PROFILE_IDS_KEY, clean.length > 0 ? JSON.stringify(clean) : null);
    },
  };
}
