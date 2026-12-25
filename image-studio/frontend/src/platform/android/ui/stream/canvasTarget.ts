import type { StudioState } from "../../../../state/studioStore.types";

export function canvasTarget(state: StudioState) {
  const path = state.sources[0]?.path;
  return path && path === state.currentImage?.savedPath &&
    (!state.maskTargetPath || state.maskTargetPath === path) ? path : null;
}
