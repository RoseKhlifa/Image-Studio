import { Download, Languages } from "lucide-react";
import type { PromptImportDialogState } from "../../../app/hooks/useDesktopPromptImport";
import type { PromptImportBilingualTextLike } from "../../../platform/runtime/hostTypes";
import { WbDialog } from "./WbDialog";
import { SettingsNote } from "./WbSettingsKit";
import { cx } from "./wbPrimitives";
import "./wb-save-dialogs.css";

// 提示词网站点「发送到桌面端」后弹出的确认框：先把中英两版提示词和换算出来的
// 尺寸摆出来，确认才写进表单。由 WbDialogGates 在 dialog.open 为真时挂载，
// useDesktopPromptImport 负责取 token、校验和真正的落盘。
export function WbPromptImportDialog({ dialog }: { dialog: PromptImportDialogState }) {
  const payload = dialog.payload;
  const aspectRatio = payload?.aspect_ratio?.trim() || "auto";
  const resolvedSize = dialog.resolvedSize || "auto";

  return (
    <WbDialog
      open={dialog.open}
      onClose={dialog.close}
      title="从 Image-Prompts 导入提示词"
      subtitle="来源站点 prompts.sorry.ink"
      icon={<Download />}
      width={680}
      footer={(
        <>
          <button type="button" className="wb-btn-primary is-plain" data-autofocus="" onClick={dialog.confirm}>
            导入到表单
          </button>
          <button type="button" className="wb-btn" onClick={dialog.close}>取消</button>
        </>
      )}
    >
      <div className="wb-pi">
        <SettingsNote>
          确认后将覆盖当前表单中的提示词、反向提示词与尺寸，不会改动参考图、模式、批处理或上游配置。
        </SettingsNote>

        <WbPromptPreview title="正向提示词" text={payload?.prompt} />
        <WbPromptPreview title="反向提示词" text={payload?.negative_prompt} />

        <div className="wb-pi-facts">
          <div className="wb-pi-fact">
            <span className="wb-hint">站点比例</span>
            <span className="wb-pi-fact-v">{aspectRatio}</span>
          </div>
          <div className="wb-pi-fact">
            <span className="wb-hint">应用后尺寸</span>
            <span className="wb-pi-fact-v">{resolvedSize}</span>
          </div>
        </div>
      </div>
    </WbDialog>
  );
}

// 一组提示词的中英两版。写进表单时优先用中文，这里两版都显示出来，
// 免得只有英文版有内容的时候看不出来导入了什么。
function WbPromptPreview({ title, text }: { title: string; text?: PromptImportBilingualTextLike | null }) {
  const zh = text?.zh?.trim() || "";
  const en = text?.en?.trim() || "";

  return (
    <section className="wb-pi-sec">
      <h3 className="wb-pi-h">
        <Languages className="wb-sm" aria-hidden="true" />
        {title}
      </h3>
      <div className="wb-pi-duo">
        <div className="wb-pi-lang">
          <span className="wb-lbl">中文</span>
          <div className={cx("wb-pi-txt wb-scroll", !zh && "is-empty")}>{zh || "(空)"}</div>
        </div>
        <div className="wb-pi-lang">
          <span className="wb-lbl">English</span>
          <div className={cx("wb-pi-txt wb-scroll", !en && "is-empty")}>{en || "(空)"}</div>
        </div>
      </div>
    </section>
  );
}
