import {
  AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical,
  Blend, Check, Loader2, TriangleAlert, X,
} from "lucide-react";
import type React from "react";
import { useStudioFields } from "../../../state/useStudioFields";
import { outpaintPlanFor } from "../../../state/studioStore.outpaint";
import {
  formatOutpaintRatio,
  formatOutpaintSize,
  isOutpaintEmpty,
  outpaintRatioValue,
  outpaintUpscaleFactor,
  OUTPAINT_ANCHORS,
  OUTPAINT_RATIO_PRESETS,
} from "../../../lib/outpaint";
import { Seg } from "./wbPrimitives";
import "./wb-outpaint.css";

// 原图在画框里的位置。图标是「贴着哪条边」的意思，窄的时候只剩图标。
const ANCHOR_ICONS: Record<string, React.ReactNode> = {
  center: <AlignCenterVertical className="wb-sm" />,
  top: <AlignStartHorizontal className="wb-sm" />,
  bottom: <AlignEndHorizontal className="wb-sm" />,
  left: <AlignStartVertical className="wb-sm" />,
  right: <AlignEndVertical className="wb-sm" />,
};

// 扩图的选项条：比例预设、原图在画框里的位置、接缝过渡、尺寸读数，和确定 / 取消。
export function WbOutpaintOptions() {
  const fields = useStudioFields([
    "outpaintDraft", "outpaintBusy",
    "apiMode", "requestPolicy", "imageModelID", "customAspectRatios",
    "setOutpaintRatio", "setOutpaintAnchor", "setOutpaintFeather", "cancelOutpaint", "confirmOutpaint",
  ]);
  const draft = fields.outpaintDraft;
  const plan = outpaintPlanFor(fields);
  if (!draft || !plan) return null;

  const empty = isOutpaintEmpty(plan.insets);
  const wantedRatio = outpaintRatioValue(draft.ratio, draft.image);
  const planRatio = plan.canvas.height > 0 ? plan.canvas.width / plan.canvas.height : null;
  // 比例预设不一定是当前模型支持的比例（比如只认 3:2 的模型拿不到 4:3），
  // 对不上就把实际用的比例说出来，不要默默改掉。
  const ratioAdjusted = !!wantedRatio && !!planRatio && Math.abs(planRatio - wantedRatio) / wantedRatio > 0.015;
  const upscale = outpaintUpscaleFactor(plan.canvas, plan.request);

  return (
    <div className="wb-optbar is-outpaint">
      <span className="wb-opt-lbl">比例</span>
      <Seg
        value={draft.ratio}
        size="sm"
        ariaLabel="扩图比例"
        options={OUTPAINT_RATIO_PRESETS.map((preset) => ({
          value: preset.value,
          label: preset.label,
          tip: preset.tip,
        }))}
        onChange={fields.setOutpaintRatio}
      />
      <span className="wb-sep" />
      <span className="wb-opt-lbl">原图位置</span>
      <Seg
        value={draft.anchor}
        size="sm"
        className="wb-op-anchors"
        ariaLabel="原图在画框里的位置"
        options={OUTPAINT_ANCHORS.map((anchor) => ({
          value: anchor.value,
          label: <>{ANCHOR_ICONS[anchor.value]}<span className="wb-t">{anchor.label}</span></>,
          ariaLabel: anchor.label,
          tip: anchor.tip,
        }))}
        onChange={fields.setOutpaintAnchor}
      />
      <span className="wb-sep" />
      <button
        type="button"
        className="wb-btn-ghost"
        aria-label="接缝过渡"
        aria-pressed={draft.feather}
        data-tip="接缝过渡|接缝处留几像素渐变；关掉则原图像素一点不动"
        onClick={() => fields.setOutpaintFeather(!draft.feather)}
      >
        <Blend className="wb-sm" />
        <span className="wb-t">接缝过渡</span>
      </button>
      <span className="wb-sep" />
      <span
        className="wb-op-read"
        data-tip={plan.request
          ? `扩好的尺寸|画框 ${formatOutpaintSize(plan.canvas)}，出图 ${formatOutpaintSize(plan.request)}，生成后按画框尺寸贴回`
          : undefined}
      >
        <span className="wb-num">{formatOutpaintSize(plan.canvas)}</span>
        <span className="wb-op-sub">{formatOutpaintRatio(plan.canvas)}</span>
        {plan.request ? (
          <span className="wb-op-out">
            <span className="wb-op-arrow">出图</span>
            <span className="wb-num">{formatOutpaintSize(plan.request)}</span>
          </span>
        ) : null}
      </span>
      {/* 角标窄了只剩图标，说明都在悬停提示里。 */}
      {ratioAdjusted ? (
        <span className="wb-op-note" data-tip={`比例已调整|当前模型只出 ${formatOutpaintRatio(plan.canvas)}，画框按它对齐，否则结果会被拉伸`}>
          <TriangleAlert className="wb-xs" aria-hidden="true" />
          <span className="wb-t">按 {formatOutpaintRatio(plan.canvas)} 对齐</span>
        </span>
      ) : null}
      {plan.clamped ? (
        <span className="wb-op-note" data-tip="已收到上限|画框超过了尺寸或 3:1 的长宽比上限，已自动收小">
          <TriangleAlert className="wb-xs" aria-hidden="true" />
          <span className="wb-t">已收到上限</span>
        </span>
      ) : null}
      {!plan.clamped && !ratioAdjusted && upscale > 1.25 ? (
        <span className="wb-op-note" data-tip="新增区域会放大|出图尺寸比画框小，贴回时要放大，新增的边会偏软。可以把画框拖小一点">
          <TriangleAlert className="wb-xs" aria-hidden="true" />
          <span className="wb-t">新增区域放大 {upscale.toFixed(1)}×</span>
        </span>
      ) : null}
      <span className="wb-grow" />
      <span className="wb-hint">
        {empty ? "拖画框的边或角，或者先选一个比例" : "原图保持不变，只有新增的边交给模型补"}
      </span>
      {/* 选项条窄到要横向滚动时，这两个按钮贴在右边不跟着滚走。 */}
      <div className="wb-op-actions">
        <button
          type="button"
          className="wb-btn is-sm"
          aria-label="取消扩图"
          data-tip="取消|回到原来的状态"
          disabled={fields.outpaintBusy}
          onClick={fields.cancelOutpaint}
        >
          <X className="wb-sm" />
          <span className="wb-t">取消</span>
        </button>
        <button
          type="button"
          className="wb-btn-primary is-plain"
          aria-label="确定扩图"
          data-tip="确定扩图|拼出扩好的底图和蒙版，然后照常点生成"
          disabled={empty || fields.outpaintBusy}
          onClick={() => void fields.confirmOutpaint()}
        >
          {fields.outpaintBusy ? <Loader2 className="wb-sm wb-op-spin" /> : <Check className="wb-sm" />}
          <span>{fields.outpaintBusy ? "处理中" : "确定扩图"}</span>
        </button>
      </div>
    </div>
  );
}
