import { useState } from "react";
import { ClipboardPaste } from "lucide-react";
import { WbDialog } from "./WbDialog";
import { SettingsNote } from "./WbSettingsKit";

// 粘贴 JSON 快捷导入。父组件只在打开时挂载它，所以关掉就会清掉文本框，
// 导入失败时父组件不关弹窗，粘好的内容还在。
export function WbUpstreamImportDialog({
  onClose,
  onImport,
}: {
  onClose: () => void;
  onImport: (raw: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    setBusy(true);
    try {
      await onImport(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <WbDialog
      open
      onClose={onClose}
      title="快捷导入上游配置"
      icon={<ClipboardPaste />}
      width={620}
      footer={(
        <>
          <button type="button" className="wb-btn-primary is-plain" disabled={busy} onClick={() => void submit()}>
            {busy ? "导入中..." : "导入"}
          </button>
          <button type="button" className="wb-btn" onClick={onClose}>取消</button>
        </>
      )}
    >
      <section className="wb-up-json">
        <p>
          直接粘贴对方给的 JSON 模板。当前支持本应用导出文件、<span className="wb-num">newapi_channel_conn</span>、OpenCode <span className="wb-num">provider</span> 配置。
        </p>
        <textarea
          className="wb-textarea"
          data-autofocus=""
          aria-label="上游配置 JSON"
          rows={12}
          value={text}
          placeholder={"在这里粘贴 JSON...\n例如 {\"_type\":\"newapi_channel_conn\",...}"}
          spellCheck={false}
          onChange={(event) => setText(event.target.value)}
        />
        <SettingsNote>
          导入后会直接生成可用配置，并把 API Key 写入系统凭据存储。若模板里自带 <span className="wb-num">/v1</span>，会自动适配成站点根地址。
        </SettingsNote>
      </section>
    </WbDialog>
  );
}
