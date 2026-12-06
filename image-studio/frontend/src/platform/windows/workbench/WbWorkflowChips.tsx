import { Lock } from "lucide-react";
import { editKeepSummary } from "../../../lib/editKeep";
import { useStudioStore } from "../../../state/studioStore";
import { WbEditKeepChipFlyout } from "./WbEditKeepPanel";
import { useFlyout } from "./wbPrimitives";
import "./wb-workflow.css";

// 输入框底部的摘要标签里，改图辅助相关的几个（保持不变的部分等）。
// 和其他摘要标签一样用 .wb-sum 按钮，点一下打开对应的设置。
export function WbWorkflowChips() {
  const flyout = useFlyout();
  const mode = useStudioStore((state) => state.mode);
  const editKeep = useStudioStore((state) => state.editKeep);
  const summary = editKeepSummary(editKeep);

  // 只有图生图、而且真的勾了东西，才值得占一个标签位。
  if (mode !== "edit" || !summary) return null;

  return (
    <>
      <button
        type="button"
        className="wb-sum is-keep"
        data-tip="改图时保持不变|点一下改设置"
        {...flyout.anchorProps}
      >
        <Lock className="wb-xs" />
        保持 {summary}
      </button>
      <WbEditKeepChipFlyout anchorRef={flyout.anchorRef} open={flyout.open} onClose={flyout.close} />
    </>
  );
}
