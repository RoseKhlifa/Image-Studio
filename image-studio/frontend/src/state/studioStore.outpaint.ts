import type { StudioState } from "./studioStore.types";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

// 扩图：把画布图放进更大的画框，新增的边由上游补全，原图部分保持不变。
export type OutpaintFields = Record<never, never>;

export type OutpaintActions = Record<never, never>;

export type OutpaintState = OutpaintFields & OutpaintActions;

export function initialOutpaintState(): OutpaintFields {
  return {};
}

export function createOutpaintActions(_store: StateAdapter): OutpaintActions {
  return {};
}
