import { useStudioStore } from "../../../state/studioStore";
import { batchProcessEnabledFor, type SubmitInput } from "../../../state/submitInput";
import type { WorkbenchLayout } from "./workbenchLayout";

export function setBatchActive(enabled: boolean) {
  const { setField, batchProcess } = useStudioStore.getState();
  setField("editSourceMode", enabled ? "batch" : "manual");
  setField("batchProcess", { ...batchProcess, enabled });
}

export async function enterBatch(choice: "folder" | "files" | "resume", reveal: WorkbenchLayout["revealInspector"]) {
  const state = useStudioStore.getState();
  if (choice === "resume") {
    setBatchActive(true);
  } else {
    // The store switches to 图生图 only after a successful pick.
    const picked = await (choice === "folder" ? state.chooseBatchInputDir() : state.chooseBatchInputFiles());
    if (!picked) return;
  }
  reveal("batch");
}

export function batchSubmitLabel(state: Pick<SubmitInput, "mode" | "editSourceMode" | "batchProcess">) {
  return batchProcessEnabledFor(state) ? `批量编辑 ${state.batchProcess.discoveredSources.length} 张` : null;
}
