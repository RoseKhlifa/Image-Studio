import { useState } from "react";
import { ClipboardPaste } from "lucide-react";
import { WbDialog } from "./WbDialog";
import { SettingsNote } from "./WbSettingsKit";

// 粘贴快捷导入：JSON 模板，或者一段带地址和 Key 的普通文字。父组件只在打开时
// 挂载它，所以关掉就会清掉文本框，导入失败时父组件不关弹窗，粘好的内容还在。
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
            {busy ? "导入中..." : "识别并导入"}
          </button>
          <button type="button" className="wb-btn" onClick={onClose}>取消</button>
        </>
      )}
    >
      <section className="wb-up-json">
        <p>
          粘贴对方给的 JSON 模板，或者直接粘一段普通文字。JSON 当前支持本应用导出文件、<span className="wb-num">newapi_channel_conn</span>、OpenCode <span className="wb-num">provider</span> 配置。
        </p>
        <textarea
          className="wb-textarea"
          data-autofocus=""
          aria-label="上游配置 JSON 或文字"
          rows={12}
          value={text}
          placeholder={"在这里粘贴...\n\nJSON：{\"_type\":\"newapi_channel_conn\",...}\n文字：地址：https://api.example.com  Key：sk-xxxxxxxx"}
          spellCheck={false}
          onChange={(event) => setText(event.target.value)}
        />
        <SettingsNote>
          普通文字会从里面认出第一个 http(s) 地址和 Key（<span className="wb-num">sk-</span> 开头，或者「Key：」「密钥：」后面那一串），认出来会生成一条新渠道让你核对，点「保存」才写入。JSON 模板照旧直接生成可用配置，并把 API Key 写入系统凭据存储。模板里自带 <span className="wb-num">/v1</span> 会自动适配成站点根地址。
        </SettingsNote>
      </section>
    </WbDialog>
  );
}
