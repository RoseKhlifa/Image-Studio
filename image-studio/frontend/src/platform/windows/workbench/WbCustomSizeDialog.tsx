import { useState } from "react";
import type React from "react";
import { ArrowLeftRight, Ruler } from "lucide-react";
import {
  formatSizeValue,
  MAX_EXACT_SIZE,
  MAX_OPENAI_IMAGE_ASPECT_RATIO,
  MAX_OPENAI_IMAGE_PIXELS,
  MIN_EXACT_SIZE,
  normalizeExactSizeDimensions,
  parseSizeValue,
  reduceAspectRatioLabel,
} from "../../../components/panel/sizeCapabilities";
import { useStudioStore } from "../../../state/studioStore";
import type { SizeValue } from "../../../types/domain";
import { WbDialog } from "./WbDialog";
import { cx } from "./wbPrimitives";
import "./wb-misc-dialogs.css";

const DEFAULT_EXACT_SIZE = { width: 1024, height: 1024 };

// 点一下只填进输入框，还要再按「应用」。都是合法尺寸：宽高是 16 的倍数、
// 最长边 ≤ 3840、宽高比 ≤ 3:1、总像素 ≤ 8294400。
const QUICK_SIZES: ReadonlyArray<{ width: number; height: number }> = [
  { width: 1024, height: 1024 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1088 },
  { width: 2560, height: 1440 },
];

// 精确尺寸：直接给上游一个 size。由 WbDialogGates 在 customSizeModalOpen
// 为真时挂载，应用成功后 applyCustomSize 自己会关掉弹窗。
export function WbCustomSizeDialog() {
  const size = useStudioStore((state) => state.size);
  const applyCustomSize = useStudioStore((state) => state.applyCustomSize);
  const close = useStudioStore((state) => state.closeCustomSizeModal);

  // 弹窗只在打开时挂载，初值直接取当前尺寸。
  const [widthInput, setWidthInput] = useState(() => String(initialSize(size).width));
  const [heightInput, setHeightInput] = useState(() => String(initialSize(size).height));

  const width = Number(widthInput);
  const height = Number(heightInput);
  const entered = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
  const normalized = entered ? normalizeExactSizeDimensions(width, height) : null;
  const snapped = !!normalized && (normalized.width !== width || normalized.height !== height);

  const message = !entered
    ? `请输入 ${MIN_EXACT_SIZE} 到 ${MAX_EXACT_SIZE} 之间的整数像素值。应用会自动收口到最接近的 16 倍数合法尺寸；最长边不能超过 ${MAX_EXACT_SIZE}px，宽高比不能超过 ${MAX_OPENAI_IMAGE_ASPECT_RATIO}:1，总像素不能超过 ${MAX_OPENAI_IMAGE_PIXELS}。`
    : !normalized
      ? `请保持宽高都在 ${MIN_EXACT_SIZE} 到 ${MAX_EXACT_SIZE}px 之间，并满足最长边不超过 ${MAX_EXACT_SIZE}px。`
      : snapped
        ? `当前输入会被收口为 ${normalized.width}×${normalized.height}。应用会自动按最接近的合法值修正，因为上游要求宽高都能被 16 整除，同时最长边不超过 ${MAX_EXACT_SIZE}px、宽高比不超过 ${MAX_OPENAI_IMAGE_ASPECT_RATIO}:1、总像素不超过 ${MAX_OPENAI_IMAGE_PIXELS}。`
        : `当前尺寸满足上游限制：宽高都能被 16 整除，最长边 ≤ ${MAX_EXACT_SIZE}px，宽高比 ≤ ${MAX_OPENAI_IMAGE_ASPECT_RATIO}:1，总像素 ≤ ${MAX_OPENAI_IMAGE_PIXELS}。`;

  function apply() {
    if (!normalized) return;
    applyCustomSize(width, height);
  }

  function onInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    apply();
  }

  return (
    <WbDialog
      open
      onClose={close}
      title="精确尺寸"
      subtitle="直接指定传给上游的 size；之后点比例或分辨率预设会退出精确尺寸。"
      icon={<Ruler />}
      width={420}
      footer={(
        <>
          <button type="button" className="wb-btn-primary is-plain" disabled={!normalized} onClick={apply}>应用</button>
          <button type="button" className="wb-btn" onClick={close}>取消</button>
        </>
      )}
    >
      <div className="wb-sz">
        <div className="wb-sz-now">
          <span className="wb-lbl">当前工作区尺寸</span>
          <span className="wb-hint wb-num">{size === "auto" ? "Auto（由上游决定）" : formatSizeValue(size)}</span>
        </div>

        <div className="wb-sz-duo">
          <label className="wb-field">
            <span className="wb-lbl">宽度 (px)</span>
            <input
              className="wb-input wb-num"
              type="number"
              inputMode="numeric"
              min={MIN_EXACT_SIZE}
              max={MAX_EXACT_SIZE}
              step={1}
              placeholder="例如 1536"
              value={widthInput}
              data-autofocus=""
              onChange={(event) => setWidthInput(event.target.value)}
              onKeyDown={onInputKeyDown}
            />
          </label>
          <button
            type="button"
            className="wb-icon-btn is-sm wb-sz-swap"
            aria-label="交换宽高"
            data-tip="交换宽高|把宽和高对调"
            onClick={() => {
              setWidthInput(heightInput);
              setHeightInput(widthInput);
            }}
          >
            <ArrowLeftRight className="wb-sm" />
          </button>
          <label className="wb-field">
            <span className="wb-lbl">高度 (px)</span>
            <input
              className="wb-input wb-num"
              type="number"
              inputMode="numeric"
              min={MIN_EXACT_SIZE}
              max={MAX_EXACT_SIZE}
              step={1}
              placeholder="例如 1024"
              value={heightInput}
              onChange={(event) => setHeightInput(event.target.value)}
              onKeyDown={onInputKeyDown}
            />
          </label>
        </div>

        <div className="wb-field">
          <span className="wb-hint">快速填入</span>
          <div className="wb-chips">
            {QUICK_SIZES.map((preset) => (
              <button
                key={`${preset.width}x${preset.height}`}
                type="button"
                className="wb-chip wb-num"
                aria-pressed={normalized?.width === preset.width && normalized?.height === preset.height}
                onClick={() => {
                  setWidthInput(String(preset.width));
                  setHeightInput(String(preset.height));
                }}
              >
                {preset.width}×{preset.height}
              </button>
            ))}
          </div>
        </div>

        <div className={cx("wb-sz-live", !entered ? null : !normalized ? "is-bad" : snapped ? "is-warn" : null)}>
          <div className="wb-sz-sum">
            {normalized ? (
              <>
                <span className="wb-num">{normalized.width} × {normalized.height}</span>
                <span className="wb-tag">比例 {reduceAspectRatioLabel(normalized.width, normalized.height) || "—"}</span>
                <span className="wb-tag wb-num">{megapixels(normalized.width, normalized.height)} MP</span>
              </>
            ) : (
              <span className="wb-num">—</span>
            )}
          </div>
          <div className="wb-sz-msg">{message}</div>
        </div>
      </div>
    </WbDialog>
  );
}

function initialSize(size: SizeValue): { width: number; height: number } {
  if (size === "auto") return DEFAULT_EXACT_SIZE;
  return parseSizeValue(size) ?? DEFAULT_EXACT_SIZE;
}

function megapixels(width: number, height: number): string {
  return (width * height / 1_000_000).toFixed(1);
}
