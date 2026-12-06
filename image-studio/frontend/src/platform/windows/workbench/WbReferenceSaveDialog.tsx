import { useState } from "react";
import type React from "react";
import { BookmarkPlus } from "lucide-react";
import {
  defaultReferenceName,
  DEFAULT_REFERENCE_CATEGORY,
  REFERENCE_CATEGORIES,
  type ReferenceCategory,
} from "../../../lib/referenceLibrary";
import { useStudioFields } from "../../../state/useStudioFields";
import { WbDialog } from "./WbDialog";
import { cx } from "./wbPrimitives";
import "./wb-workflow.css";

// 收藏对话框：填名字、选分类，保存时把图片复制一份进应用的导入目录。
// 由 WbWorkflowDialogs 在 referenceSaveTarget 有值时挂载。
export function WbReferenceSaveDialog() {
  const { referenceSaveTarget, referenceSaving, confirmReferenceSave, closeReferenceSave } = useStudioFields([
    "referenceSaveTarget", "referenceSaving", "confirmReferenceSave", "closeReferenceSave",
  ]);
  const target = referenceSaveTarget;
  // 名字默认取提示词开头或文件名，打开时定一次。
  const [name, setName] = useState(() => defaultReferenceName({
    prompt: target?.prompt,
    path: target?.path,
    fileName: target?.fileName,
  }));
  const [category, setCategory] = useState<ReferenceCategory>(DEFAULT_REFERENCE_CATEGORY);

  if (!target) return null;

  function save() {
    if (referenceSaving) return;
    void confirmReferenceSave(name, category);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    save();
  }

  return (
    <WbDialog
      open
      onClose={closeReferenceSave}
      title="加入常用参考图"
      subtitle="会把这张图复制一份到应用的导入目录，原图删了收藏也还在。"
      icon={<BookmarkPlus />}
      width={420}
      footer={(
        <>
          <button type="button" className="wb-btn-primary is-plain" disabled={referenceSaving} onClick={save}>
            {referenceSaving ? "保存中" : "保存"}
          </button>
          <button type="button" className="wb-btn" onClick={closeReferenceSave}>取消</button>
        </>
      )}
    >
      <div className="wb-rs">
        <label className="wb-field">
          <span className="wb-lbl">名字</span>
          <input
            className="wb-input"
            type="text"
            value={name}
            placeholder="例如 主推款马克杯"
            data-autofocus=""
            onChange={(event) => setName(event.target.value)}
            onKeyDown={onKeyDown}
          />
        </label>
        <div className="wb-field">
          <span className="wb-lbl">分类</span>
          <div className="wb-rs-cats">
            {REFERENCE_CATEGORIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={cx("wb-chip")}
                aria-pressed={category === item.id}
                onClick={() => setCategory(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        {target.fileName ? <span className="wb-hint">来自 {target.fileName}</span> : null}
      </div>
    </WbDialog>
  );
}
