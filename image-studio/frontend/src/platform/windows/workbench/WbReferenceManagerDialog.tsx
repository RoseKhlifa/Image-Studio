import { useEffect, useRef } from "react";
import type React from "react";
import { ChevronDown, FolderOpen, ImageOff, Images, Trash2 } from "lucide-react";
import {
  MAX_REFERENCE_ITEMS,
  REFERENCE_CATEGORIES,
  sortReferenceItems,
  type ReferenceCategory,
  type ReferenceItem,
} from "../../../lib/referenceLibrary";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { wbConfirm } from "./WbConfirm";
import { WbDialog } from "./WbDialog";
import "./wb-workflow.css";

// 素材库管理：改名、改分类、删除、从文件添加。
// 由 WbWorkflowDialogs 在 referenceManagerOpen 为真时挂载。
export function WbReferenceManagerDialog() {
  const {
    references, referencePreviews, closeReferenceManager, ensureReferencePreviews,
    updateReference, deleteReference, addReferenceFromFile,
  } = useStudioFields([
    "references", "referencePreviews", "closeReferenceManager", "ensureReferencePreviews",
    "updateReference", "deleteReference", "addReferenceFromFile",
  ]);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void ensureReferencePreviews();
  }, [ensureReferencePreviews, references.length]);

  const items = sortReferenceItems(references);

  function onFilePick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // 浏览器层选文件：这样拿到的是完整图片，不受宿主托管目录限制。
    if (file) void addReferenceFromFile(file);
    event.target.value = "";
  }

  async function remove(item: ReferenceItem) {
    const ok = await wbConfirm({
      title: `删除「${item.name}」？`,
      message: "只从素材库里移除这一条，已经加进参考图的不受影响。",
      confirmLabel: "删除",
      danger: true,
    });
    if (ok) deleteReference(item.id);
  }

  return (
    <WbDialog
      open
      onClose={closeReferenceManager}
      title="常用参考图"
      subtitle="这里的图存在应用的导入目录里，不会被清理。"
      icon={<Images />}
      width={560}
      footerStart={<span className="wb-hint wb-num">{references.length} / {MAX_REFERENCE_ITEMS}</span>}
      footer={(
        <>
          <button type="button" className="wb-btn" onClick={() => fileRef.current?.click()}>
            <FolderOpen className="wb-sm" />
            从文件添加
          </button>
          <button type="button" className="wb-btn" onClick={closeReferenceManager}>关闭</button>
        </>
      )}
    >
      <div className="wb-rl">
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          style={{ display: "none" }}
          onChange={onFilePick}
        />
        {items.length === 0 ? (
          <div className="wb-rl-empty">
            还没有素材。<br />
            出图后在画布「更多」里点「加入常用参考图」，或用下面的「从文件添加」。
          </div>
        ) : (
          <div className="wb-rl-list wb-scroll">
            {items.map((item) => (
              <WbReferenceRow
                key={item.id}
                item={item}
                missing={referencePreviews[item.id]?.missing === true}
                previewURL={referencePreviews[item.id]?.url ?? ""}
                onRename={(name) => updateReference(item.id, { name })}
                onCategory={(category) => updateReference(item.id, { category })}
                onDelete={() => void remove(item)}
              />
            ))}
          </div>
        )}
      </div>
    </WbDialog>
  );
}

function WbReferenceRow({
  item,
  missing,
  previewURL,
  onRename,
  onCategory,
  onDelete,
}: {
  item: ReferenceItem;
  missing: boolean;
  previewURL: string;
  onRename: (name: string) => void;
  onCategory: (category: ReferenceCategory) => void;
  onDelete: () => void;
}) {
  const markReferenceMissing = useStudioStore((state) => state.markReferenceMissing);

  return (
    <div className="wb-rl-item">
      <span className="wb-rl-thumb">
        {missing || !previewURL ? (
          <ImageOff className="wb-sm" />
        ) : (
          <img src={previewURL} alt="" loading="lazy" decoding="async" onError={() => markReferenceMissing(item.id)} />
        )}
      </span>
      <div className="wb-rl-fields">
        <input
          className="wb-input wb-rl-name"
          type="text"
          aria-label={`${item.name} 的名字`}
          defaultValue={item.name}
          // 改完离开输入框就保存，留空当没改。
          onBlur={(event) => onRename(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            event.currentTarget.blur();
          }}
        />
        <span className="wb-sel">
          <select
            className="wb-select wb-rl-cat"
            aria-label={`${item.name} 的分类`}
            value={item.category}
            onChange={(event) => onCategory(event.target.value as ReferenceCategory)}
          >
            {REFERENCE_CATEGORIES.map((category) => (
              <option key={category.id} value={category.id}>{category.label}</option>
            ))}
          </select>
          <ChevronDown className="wb-xs" aria-hidden="true" />
        </span>
      </div>
      <span className="wb-rl-meta">
        {missing ? <span className="wb-rl-miss">文件不在了</span> : null}
      </span>
      <button
        type="button"
        className="wb-icon-btn is-sm"
        aria-label={`删除 ${item.name}`}
        data-tip="从素材库删除"
        onClick={onDelete}
      >
        <Trash2 className="wb-sm" />
      </button>
    </div>
  );
}
