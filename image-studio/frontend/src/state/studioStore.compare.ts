import type { StudioState } from "./studioStore.types";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

// 对比出图：同一个提示词同时发给几个生图渠道，画布按上游分格出图。
export type CompareFields = {
  compareEnabled: boolean;
  compareProfileIds: string[];
};

export type CompareActions = {
  setCompareEnabled: (on: boolean) => void;
  setCompareProfileIds: (ids: string[]) => void;
};

export type CompareState = CompareFields & CompareActions;

export function initialCompareState(): CompareFields {
  return { compareEnabled: false, compareProfileIds: [] };
}

export function createCompareActions(store: StateAdapter): CompareActions {
  return {
    setCompareEnabled(on) {
      store.setState({ compareEnabled: on });
    },
    setCompareProfileIds(ids) {
      store.setState({ compareProfileIds: ids });
    },
  };
}
