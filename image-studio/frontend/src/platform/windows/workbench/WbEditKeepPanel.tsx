import { useState } from "react";
import type React from "react";
import { Check, Info, Lock } from "lucide-react";
import {
  EDIT_KEEP_OPTIONS,
  editKeepClause,
  promptLooksChinese,
} from "../../../lib/editKeep";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { Flyout, useFlyout } from "./wbPrimitives";
import "./wb-workflow.css";

// 改图时要求保持不变的部分。只是提示词约束，模型不保证照做，所以界面上
// 一直留着「要严格不动就用蒙版」这句。
function WbEditKeepPanel() {
  const { editKeep, toggleEditKeepId } = useStudioFields(["editKeep", "toggleEditKeepId"]);
  // 打开时读一次提示词就够：浮层只在打开时量尺寸，订阅 prompt 会让它边打字边变。
  const [chinese] = useState(() => promptLooksChinese(useStudioStore.getState().prompt));
  const clause = editKeepClause(editKeep, chinese);

  return (
    <>
      <div className="wb-keep-list">
        {EDIT_KEEP_OPTIONS.map((option) => {
          const checked = editKeep.includes(option.id);
          return (
            <button
              key={option.id}
              type="button"
              className="wb-keep-row"
              role="checkbox"
              aria-checked={checked}
              onClick={() => toggleEditKeepId(option.id)}
            >
              <span className="wb-keep-box" aria-hidden="true">{checked ? <Check /> : null}</span>
              <span className="wb-keep-text">
                <b>{option.label}</b>
                <span>{option.hint}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div className={`wb-keep-prev${clause ? "" : " is-empty"}`}>
        {clause ? (
          <>
            <b>会加到提示词末尾</b>
            {clause}
          </>
        ) : "勾一项看看会加什么"}
      </div>
      <div className="wb-keep-foot">
        <Info className="wb-xs" />
        <span>只是提示词约束，要严格不动的区域请用蒙版画笔</span>
      </div>
    </>
  );
}

// 工具行里的「保持」按钮，只在图生图时出现。
export function WbEditKeepButton() {
  const flyout = useFlyout();
  const editKeep = useStudioStore((state) => state.editKeep);

  return (
    <>
      <button
        type="button"
        className="wb-btn-ghost"
        aria-pressed={editKeep.length > 0}
        data-tip="改图时保持不变|人物、商品、背景这些不让模型乱改"
        {...flyout.anchorProps}
      >
        <Lock className="wb-sm" />
        <span className="wb-t">保持{editKeep.length > 0 ? ` ${editKeep.length}` : ""}</span>
      </button>
      <Flyout
        anchorRef={flyout.anchorRef}
        open={flyout.open}
        onClose={flyout.close}
        side="top"
        align="start"
        role="dialog"
        ariaLabel="改图时保持不变"
        className="wb-keep-fly"
      >
        <WbEditKeepPanel />
      </Flyout>
    </>
  );
}

// 输入框底部摘要标签上的入口，打开的是同一套设置。
export function WbEditKeepChipFlyout({
  anchorRef,
  open,
  onClose,
}: {
  anchorRef: React.RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Flyout
      anchorRef={anchorRef}
      open={open}
      onClose={onClose}
      side="top"
      align="start"
      role="dialog"
      ariaLabel="改图时保持不变"
      className="wb-keep-fly"
    >
      <WbEditKeepPanel />
    </Flyout>
  );
}
