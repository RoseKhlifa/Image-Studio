import { useState } from "react";
import { AndroidCanvasWorkspace } from "../../canvas/AndroidCanvasWorkspace";
import { useStudioStore } from "../../../../state/studioStore";
import type { StudioState } from "../../../../state/studioStore.types";
import { useChat } from "../contracts";
import "./stream.css";

export function canvasTarget(state: StudioState) {
  const path = state.sources[0]?.path;
  return path && path === state.currentImage?.savedPath &&
    (!state.maskTargetPath || state.maskTargetPath === path) ? path : null;
}

export function CanvasScreen() {
  const { nav } = useChat();
  const path = useStudioStore(canvasTarget);
  const [original] = useState(path);
  if (!original || path !== original) return <div className="isc-center">原图变了，请返回重新选择</div>;
  return <div className="isc-canvas">
    <AndroidCanvasWorkspace onGoCompose={() => {
      const state = useStudioStore.getState();
      if (canvasTarget(state) === original) nav.home();
      else state.pushToast("原图变了，请重新选择", "warn");
    }} />
  </div>;
}
