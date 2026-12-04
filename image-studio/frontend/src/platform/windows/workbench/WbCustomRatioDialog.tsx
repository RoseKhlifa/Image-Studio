import { useState } from "react";
import type React from "react";
import { Plus, Proportions, Trash2 } from "lucide-react";
import { isBuiltInAspectRatio } from "../../../components/panel/sizeCapabilities";
import {
  buildCustomAspectRatioId,
  buildCustomAspectRatioLabel,
  MAX_CUSTOM_ASPECT_RATIOS,
} from "../../../lib/customAspectRatios";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { WbDialog } from "./WbDialog";
import { cx } from "./wbPrimitives";
import "./wb-misc-dialogs.css";

// 自定义比例：保存下来的比例会出现在参数面板的比例按钮区。由 WbDialogGates
// 在 customAspectRatioModalOpen 为真时挂载。
export function WbCustomRatioDialog() {
  const { customAspectRatios, addCustomAspectRatio, deleteCustomAspectRatio } = useStudioFields([
    "customAspectRatios", "addCustomAspectRatio", "deleteCustomAspectRatio",
  ]);
  const close = useStudioStore((state) => state.closeCustomAspectRatioModal);
  const [widthInput, setWidthInput] = useState("");
  const [heightInput, setHeightInput] = useState("");

  // 和 makeCustomAspectRatio 一样按正整数收口。
  const width = Math.floor(Number(widthInput));
  const height = Math.floor(Number(heightInput));
  const blank = !widthInput.trim() && !heightInput.trim();
  const valid = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
  const label = valid ? buildCustomAspectRatioLabel(width, height) : "";
  const id = valid ? buildCustomAspectRatioId(width, height) : "";
  const builtin = valid && isBuiltInAspectRatio(width, height);
  const duplicate = valid && customAspectRatios.some((item) => item.id === id);
  const full = customAspectRatios.length >= MAX_CUSTOM_ASPECT_RATIOS;
  const canAdd = valid && !builtin && !duplicate && !full;

  const message = blank
    ? "使用正整数录入宽高，例如 4:5、21:9、7:3。"
    : !valid
      ? "请输入有效的宽高比例"
      : builtin
        ? "这个比例已经内置了"
        : duplicate
          ? `比例 ${label} 已存在`
          : full
            ? `最多保存 ${MAX_CUSTOM_ASPECT_RATIOS} 个自定义比例`
            : `当前将保存为 ${label}${id !== label ? `（归一化 ${id}）` : ""}`;

  function add() {
    if (!canAdd) return;
    if (addCustomAspectRatio(width, height)) {
      setWidthInput("");
      setHeightInput("");
    }
  }

  function onInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    add();
  }

  const preview = valid ? previewRect(width, height, 104, 68) : null;

  return (
    <WbDialog
      open
      onClose={close}
      title="自定义比例"
      subtitle="保存后会出现在比例按钮区，并按当前 1K / 2K / 4K 档位换算成像素尺寸。"
      icon={<Proportions />}
      width={440}
      footer={(
        <>
          <button type="button" className="wb-btn-primary is-plain" disabled={!canAdd} onClick={add}>
            <Plus className="wb-sm" />添加
          </button>
          <button type="button" className="wb-btn" onClick={close}>关闭</button>
        </>
      )}
    >
      <div className="wb-rt">
        <div className="wb-rt-new">
          <div className="wb-rt-prev" aria-hidden="true">
            {preview ? (
              <span className="wb-rt-box" style={{ width: preview.width, height: preview.height }} />
            ) : (
              <span className="wb-hint">—</span>
            )}
          </div>
          <div className="wb-rt-fields">
            <div className="wb-rt-duo">
              <label className="wb-field">
                <span className="wb-lbl">宽</span>
                <input
                  className="wb-input wb-num"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  placeholder="例如 21"
                  value={widthInput}
                  data-autofocus=""
                  onChange={(event) => setWidthInput(event.target.value)}
                  onKeyDown={onInputKeyDown}
                />
              </label>
              <div className="wb-rt-colon" aria-hidden="true">:</div>
              <label className="wb-field">
                <span className="wb-lbl">高</span>
                <input
                  className="wb-input wb-num"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  placeholder="例如 9"
                  value={heightInput}
                  onChange={(event) => setHeightInput(event.target.value)}
                  onKeyDown={onInputKeyDown}
                />
              </label>
            </div>
            <div className={cx("wb-hint wb-rt-msg", !blank && !canAdd && "is-warn")}>{message}</div>
          </div>
        </div>

        <div className="wb-row">
          <span className="wb-lbl">已保存的自定义比例</span>
          <span className="wb-hint wb-num">{customAspectRatios.length} / {MAX_CUSTOM_ASPECT_RATIOS}</span>
        </div>

        {customAspectRatios.length === 0 ? (
          <div className="wb-rt-empty">还没有自定义比例，先在上面添加一个。</div>
        ) : (
          <div className="wb-rt-list wb-scroll">
            {customAspectRatios.map((ratio) => {
              const shape = previewRect(ratio.width, ratio.height, 26, 18);
              return (
                <div key={ratio.id} className="wb-rt-item">
                  <span className="wb-rt-chip" aria-hidden="true">
                    <span style={{ width: shape.width, height: shape.height }} />
                  </span>
                  <span className="wb-rt-text">
                    <span className="wb-rt-t">{ratio.label}</span>
                    <span className="wb-rt-d">归一化比例 {ratio.id}</span>
                  </span>
                  <button
                    type="button"
                    className="wb-icon-btn is-sm"
                    aria-label={`删除 ${ratio.label}`}
                    data-tip={`删除 ${ratio.label}`}
                    onClick={() => deleteCustomAspectRatio(ratio.id)}
                  >
                    <Trash2 className="wb-sm" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </WbDialog>
  );
}

function previewRect(width: number, height: number, maxWidth: number, maxHeight: number): { width: number; height: number } {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const scale = Math.min(maxWidth / safeWidth, maxHeight / safeHeight);
  return {
    width: Math.max(8, Math.round(safeWidth * scale)),
    height: Math.max(8, Math.round(safeHeight * scale)),
  };
}
