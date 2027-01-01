import { useState } from "react";
import { FileText, List, X } from "lucide-react";
import { fileTip, usePromptFile } from "../../../components/panel/usePromptFile";
import { useStudioStore } from "../../../state/studioStore";
import { WbDialog } from "./WbDialog";
import { Flyout, MenuItem, useFlyout } from "./wbPrimitives";
import "./wb-prompt-file.css";

export function WbPromptFile() {
  const menu = useFlyout();
  const file = usePromptFile(true);
  return <>
    <button type="button" className="wb-btn-ghost" aria-label="从文件导入" data-tip={fileTip} {...menu.anchorProps}>
      <FileText className="wb-sm" /><span className="wb-t">从文件导入</span>
    </button>
    <Flyout anchorRef={menu.anchorRef} open={menu.open} onClose={menu.close} side="top" ariaLabel="从文件导入">
      <MenuItem icon={<FileText />} onSelect={() => { menu.close(); file.pick(); }}>从文件导入</MenuItem>
      <MenuItem icon={<List />} onSelect={() => { menu.close(); file.pick(true); }}>导入提示词列表…</MenuItem>
    </Flyout>
    {file.field}
    <WbImportDialog file={file} />
  </>;
}

export function WbImportDialog({ file }: { file: ReturnType<typeof usePromptFile> }) {
  const data = file.pending;
  if (!data) return null;
  return <WbDialog open onClose={file.close} title="从文件导入" subtitle={data.name} icon={<FileText />} width={420}
    footer={<button className="wb-btn" onClick={file.close}>取消</button>}>
    <div className="wb-import-options">
      <button className="wb-btn" onClick={file.replace}>替换当前提示词</button>
      <button className="wb-btn" onClick={file.append}>接在后面</button>
      {data.total > 0 && <button className="wb-btn" onClick={file.list}><List className="wb-sm" />每行一条，逐条出图（{data.total} 条）</button>}
    </div>
  </WbDialog>;
}

export function WbPromptList() {
  const [view, setView] = useState(false);
  const id = useStudioStore(s => s.activeWorkspaceId);
  const list = useStudioStore(s => s.promptLists[id]);
  const running = useStudioStore(s => s.isRunning);
  if (!list) return null;
  function remove(index?: number) {
    const state = useStudioStore.getState();
    const promptLists = { ...state.promptLists };
    const current = promptLists[id];
    if (state.isRunning || !current) return;
    if (index === undefined || current.lines.length === 1) delete promptLists[id];
    else promptLists[id] = {
      ...current, lines: current.lines.filter((_, i) => i !== index),
      failed: current.failed.filter(i => i !== index).map(i => i > index ? i - 1 : i),
    };
    useStudioStore.setState({ promptLists });
  }
  return <>
    <div className="wb-list-strip">
      <List className="wb-sm" />
      <span title={list.name}>提示词列表 · {list.lines.length} 条 · 来自 {list.name}</span>
      {!running && list.failed.length > 0 && <button className="wb-btn" onClick={() => void useStudioStore.getState().submit({ retryPromptList: true })}>重画失败的 {list.failed.length} 条</button>}
      <button className="wb-btn-ghost" onClick={() => setView(true)}>查看</button>
      <button className="wb-btn-ghost" disabled={running} onClick={() => remove()}>退出列表</button>
    </div>
    <WbDialog open={view} title="提示词列表" subtitle={list.name} onClose={() => setView(false)}>
      {list.lines.map((line, index) => <div className="wb-list-row" key={index}>
        <span>{index + 1}. {line}</span>
        {list.failed.includes(index) && <b>失败</b>}
        <button className="wb-btn-ghost" aria-label={`移除第 ${index + 1} 条`} disabled={running} onClick={() => remove(index)}><X className="wb-sm" /></button>
      </div>)}
    </WbDialog>
  </>;
}
