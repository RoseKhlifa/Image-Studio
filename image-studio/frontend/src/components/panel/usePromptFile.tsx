import { useRef, useState, type DragEvent } from "react";
import { FileText } from "lucide-react";
import { isPromptFile, parsePromptList, PROMPT_ACCEPT, PROMPT_LIMIT, readPromptFile } from "../../lib/promptFile";
import { useStudioStore } from "../../state/studioStore";
import { requestUIConfirm } from "../../state/uiConfirm";
import { Modal } from "../common/Modal";

export const fileTip = "把 txt / md 文件的内容填进提示词";

type Pending = { name: string; text: string; id: string; lines: string[]; total: number };

export function usePromptFile(allowList = false, onImported?: () => void) {
  const input = useRef<HTMLInputElement>(null);
  const listOnly = useRef(false);
  const [pending, setPending] = useState<Pending>();
  const id = useStudioStore(s => s.activeWorkspaceId);
  const close = () => setPending(undefined);

  function fill(file: Pending, append: boolean) {
    close();
    const state = useStudioStore.getState();
    if (state.activeWorkspaceId !== file.id) return;
    const before = state.prompt;
    const after = append && before ? before + "\n" + file.text : file.text;
    state.setField("prompt", after);
    onImported?.();
    state.pushToast("已导入提示词", "success", 12000, {
      label: "撤销",
      onClick() {
        const current = useStudioStore.getState();
        if (current.activeWorkspaceId === file.id && current.prompt === after) current.setField("prompt", before);
        else current.pushToast("提示词或工作区已变化，无法撤销", "info");
      },
    });
  }

  async function loadList(file: Pending) {
    close();
    if (!file.lines.length) return useStudioStore.getState().pushToast("没有可用的提示词行", "warn");
    if (file.total > PROMPT_LIMIT && !await requestUIConfirm({
      title: `文件中有 ${file.total} 条提示词，最多导入 ${PROMPT_LIMIT} 条`,
      confirmLabel: "使用前 500 条",
    })) return;
    const state = useStudioStore.getState();
    if (file.id !== state.activeWorkspaceId || state.isRunning) return state.pushToast("工作区已切换或正在出图，请稍后再导入", "warn");
    useStudioStore.setState({ promptLists: { ...state.promptLists, [id]: {
      name: file.name, lines: file.lines, failed: [], completed: 0,
    } } });
  }

  async function read(file: File, asList: boolean) {
    try {
      const text = await readPromptFile(file);
      const state = useStudioStore.getState();
      if (state.activeWorkspaceId !== id) return;
      const data = { id, name: file.name, text, ...(allowList ? parsePromptList(text) : { lines: [], total: 0 }) };
      if (asList) return loadList(data);
      if (state.prompt.trim() || (allowList && text.split(/\r\n?|\n/).filter(line => line.trim()).length > 1)) setPending(data);
      else fill(data, false);
    } catch (error) {
      useStudioStore.getState().pushToast(error instanceof Error ? error.message : "文件读取失败", "warn");
    }
  }

  return {
    pending: pending?.id === id ? pending : undefined, close,
    replace: () => pending && fill(pending, false),
    append: () => pending && fill(pending, true),
    list: () => pending && void loadList(pending),
    pick(asList = false) {
      listOnly.current = asList;
      input.current?.click();
    },
    drop(event: DragEvent) {
      const file = Array.from(event.dataTransfer.files).find(isPromptFile);
      if (!file) return;
      event.preventDefault();
      void read(file, false);
    },
    field: <input hidden type="file" ref={input} accept={PROMPT_ACCEPT} onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) return read(file, listOnly.current);
    }} />,
  };
}

export function PromptFileButton({ className, disabled, onImported, iconOnly }: {
  className?: string; disabled?: boolean; onImported?: () => void; iconOnly?: boolean;
}) {
  const file = usePromptFile(false, onImported);
  return <>
    <button type="button" className={className} disabled={disabled} title={fileTip} aria-label="从文件导入" onClick={() => file.pick()}>
      <FileText size={iconOnly ? 16 : 20} />{!iconOnly && "从文件导入"}
    </button>
    <PromptFileModal file={file} />
  </>;
}

export function PromptFileModal({ file }: { file: ReturnType<typeof usePromptFile> }) {
  return <>
    {file.field}
    {file.pending && <Modal open title="从文件导入" onClose={file.close}>
      <div className="isc-add-menu flex flex-col gap-2">
        <button type="button" onClick={file.replace}>替换当前提示词</button>
        <button type="button" onClick={file.append}>接在后面</button>
        <button type="button" onClick={file.close}>取消</button>
      </div>
    </Modal>}
  </>;
}
