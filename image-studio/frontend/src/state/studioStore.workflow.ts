import type { EditKeepId } from "../lib/editKeep";
import type { HistoryItem } from "../types/domain";
import type { StudioState } from "./studioStore.types";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

// 改图更稳和场景模板：图生图时保持不变的部分、常用参考图、场景入口。
export type WorkflowFields = {
  // 图生图时要求保持不变的部分，提交时拼进提示词（见 lib/editKeep.ts）。
  editKeep: EditKeepId[];
};

export type WorkflowActions = {
  setEditKeep: (ids: EditKeepId[]) => void;
  // 把一张图存进常用参考图。画布「更多」菜单和历史菜单都走这里。
  saveImageToReferences: (item: HistoryItem) => void;
};

export type WorkflowState = WorkflowFields & WorkflowActions;

export function initialWorkflowState(): WorkflowFields {
  return { editKeep: [] };
}

export function createWorkflowActions(store: StateAdapter): WorkflowActions {
  return {
    setEditKeep(ids) {
      store.setState({ editKeep: ids });
    },
    saveImageToReferences(_item) {
      // 常用参考图还没接上。
    },
  };
}
