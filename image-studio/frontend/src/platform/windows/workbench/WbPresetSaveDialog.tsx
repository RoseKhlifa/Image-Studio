import { useRef, useState } from "react";
import { ChevronDown, Save } from "lucide-react";
import { STYLE_CHIPS } from "../../../components/panel/panelOptions";
import { formatSizeValue } from "../../../components/panel/sizeCapabilities";
import type {
  AutoAspectResolutionPreset,
  BackgroundValue,
  ImageStyleValue,
  InputFidelityValue,
  ModerationValue,
  OutputFormatValue,
  Preset,
  QualityValue,
  SizeValue,
} from "../../../types/domain";
import { WbDialog } from "./WbDialog";
import { qualityTierLabel } from "./WbInspectorFields";
import { cx } from "./wbPrimitives";
import "./wb-preset-dialogs.css";

// 预设记下来的那组参数。已保存的 Preset 和当前参数的 PresetStateSnapshot 都符合
// 这个形状，所以存为预设和预设管理两个弹窗共用下面这些描述函数。
export type PresetParams = {
  size: SizeValue;
  quality: QualityValue;
  outputFormat?: OutputFormatValue;
  frameCount?: number;
  frameDurationMs?: number;
  negativePrompt: string;
  background?: BackgroundValue;
  outputCompression?: number;
  inputFidelity?: InputFidelityValue;
  imageStyle?: ImageStyleValue;
  moderation?: ModerationValue;
  batchCount: number;
  styleTag?: string;
  editAutoAspectResolution?: AutoAspectResolutionPreset;
};

export type PresetRow = { key: string; value: string; wide?: boolean };

const BACKGROUND_LABELS: Record<BackgroundValue, string> = { auto: "自动", transparent: "透明", opaque: "不透明" };
const FIDELITY_LABELS: Record<InputFidelityValue, string> = { auto: "默认", low: "低保真", high: "高保真" };

export function presetStyleLabel(styleTag: string | undefined): string {
  if (!styleTag) return "默认";
  return STYLE_CHIPS.find((item) => item.id === styleTag)?.label ?? styleTag;
}

// 按源图比例时尺寸本身不生效，所以直接显示分辨率档位。
export function presetSizeLabel(params: PresetParams): string {
  return params.editAutoAspectResolution
    ? `按源图 ${params.editAutoAspectResolution.toUpperCase()}`
    : formatSizeValue(params.size);
}

export function presetFormatLabel(params: PresetParams): string {
  return (params.outputFormat ?? "png").toUpperCase();
}

// 列表里的一行说明。
export function presetSummaryLine(params: PresetParams): string {
  return [
    presetSizeLabel(params),
    qualityTierLabel(params.quality),
    presetFormatLabel(params),
    `${params.batchCount} 张`,
  ].join(" · ");
}

export function presetCoreRows(params: PresetParams): PresetRow[] {
  return [
    { key: "尺寸", value: presetSizeLabel(params) },
    { key: "质量", value: qualityTierLabel(params.quality) },
    { key: "格式", value: presetFormatLabel(params) },
    { key: "风格", value: presetStyleLabel(params.styleTag) },
    { key: "张数", value: `${params.batchCount} 张` },
  ];
}

// 只列和默认值不一样的高级参数，免得清单变成一堵文字墙。
export function presetExtraRows(params: PresetParams): PresetRow[] {
  const rows: PresetRow[] = [];
  const format = params.outputFormat ?? "png";
  const raster = format !== "gif" && format !== "svg";
  if (params.editAutoAspectResolution) {
    rows.push({ key: "尺寸策略", value: `按源图比例 · ${params.editAutoAspectResolution.toUpperCase()}` });
  }
  if (format === "gif" && Number.isFinite(params.frameCount) && Number.isFinite(params.frameDurationMs)) {
    rows.push({ key: "动画", value: `${params.frameCount} 帧 · 每帧 ${params.frameDurationMs} ms` });
  }
  if (raster && params.background && params.background !== "auto") {
    rows.push({ key: "背景", value: BACKGROUND_LABELS[params.background] });
  }
  if ((format === "jpeg" || format === "webp") && typeof params.outputCompression === "number") {
    rows.push({ key: "压缩质量", value: String(params.outputCompression) });
  }
  if (params.inputFidelity && params.inputFidelity !== "auto") {
    rows.push({ key: "输入保真", value: FIDELITY_LABELS[params.inputFidelity] });
  }
  if (params.imageStyle && params.imageStyle !== "default") {
    rows.push({ key: "图像风格", value: params.imageStyle });
  }
  if (params.moderation === "low") rows.push({ key: "内容审核", value: "宽松" });
  const negative = params.negativePrompt.trim();
  if (negative) rows.push({ key: "负向词", value: negative, wide: true });
  return rows;
}

// 参数清单：键在左、值在右，两列铺开。过长的值（负向词）自己占满一行，
// 最多两行，所以不塞进气泡提示里。
export function PresetRowList({ rows, className }: { rows: PresetRow[]; className?: string }) {
  return (
    <div className={cx("wb-pkv", className)}>
      {rows.map((row) => (
        <div key={row.key} className={cx("wb-pkv-i", row.wide && "is-wide")}>
          <span className="wb-pkv-k">{row.key}</span>
          <span className={cx("wb-pkv-v", !row.wide && "wb-num")}>{row.value}</span>
        </div>
      ))}
    </div>
  );
}

export type WbPresetSaveDialogProps = {
  // 当前参数，用来列出这条预设会记下什么。
  snapshot: PresetParams;
  presets: Preset[];
  // 当前参数对应的预设（选中的或正好匹配的），可以直接覆盖。
  currentPreset: { id: string; name: string } | null;
  suggestedName: string;
  // 能绑定的出图渠道，和当前选中的那个。
  profiles: ReadonlyArray<{ id: string; name: string }>;
  activeProfileId: string;
  onClose: () => void;
  // 都返回成功与否：成功才关弹窗，和旧的保存弹窗一致。profileId 为 "" = 不绑定渠道。
  onOverwrite: (id: string, profileId: string) => boolean;
  onSaveAsNew: (name: string, profileId: string) => string | null;
};

// 把当前参数存成预设：有可覆盖的预设时先选覆盖还是新建，否则直接填名字。
// 只在打开期间挂载，所以 useState 的初值就是每次打开的重置。
export function WbPresetSaveDialog({
  snapshot,
  presets,
  currentPreset,
  suggestedName,
  profiles,
  activeProfileId,
  onClose,
  onOverwrite,
  onSaveAsNew,
}: WbPresetSaveDialogProps) {
  const [target, setTarget] = useState<"current" | "new">(currentPreset ? "current" : "new");
  const [name, setName] = useState(suggestedName);
  // 覆盖时沿用那条预设原来的绑定，新建默认不绑定。
  const [profileId, setProfileId] = useState(
    () => presets.find((preset) => preset.id === currentPreset?.id)?.profileId ?? "",
  );
  const nameRef = useRef<HTMLInputElement | null>(null);
  const trimmed = name.trim();
  const duplicate = trimmed ? presets.find((preset) => preset.name.trim() === trimmed) ?? null : null;
  const valid = target === "current" ? !!currentPreset : !!trimmed;
  const rows = [...presetCoreRows(snapshot), ...presetExtraRows(snapshot)];

  function submit() {
    if (target === "current" && currentPreset) {
      if (onOverwrite(currentPreset.id, profileId)) onClose();
      return;
    }
    if (!trimmed) return;
    if (onSaveAsNew(trimmed, profileId)) onClose();
  }

  function pickNew() {
    setTarget("new");
    window.requestAnimationFrame(() => nameRef.current?.focus());
  }

  return (
    <WbDialog
      open
      onClose={onClose}
      title="存为预设"
      subtitle={currentPreset
        ? "选择覆盖当前预设，或把这组参数另存成一个新预设。"
        : "把当前参数另存成一个新的预设，方便后续直接切换。"}
      icon={<Save />}
      width={440}
      footer={(
        <>
          <button type="button" className="wb-btn-primary is-plain" disabled={!valid} onClick={submit}>保存</button>
          <button type="button" className="wb-btn" onClick={onClose}>取消</button>
        </>
      )}
    >
      <div className="wb-ps">
        {currentPreset ? (
          <div className="wb-ps-targets" role="radiogroup" aria-label="保存方式">
            <button
              type="button"
              role="radio"
              aria-checked={target === "current"}
              className="wb-ps-target"
              data-autofocus=""
              onClick={() => setTarget("current")}
            >
              <span className="wb-radio" aria-hidden="true" />
              <span className="wb-ps-text">
                <span className="wb-ps-t">保存到当前预设「{currentPreset.name}」</span>
                <span className="wb-ps-d">保留名称，直接用当前参数覆盖这条预设。</span>
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={target === "new"}
              className="wb-ps-target"
              onClick={pickNew}
            >
              <span className="wb-radio" aria-hidden="true" />
              <span className="wb-ps-text">
                <span className="wb-ps-t">保存到新的预设</span>
                <span className="wb-ps-d">保留现有预设，同时新增一条可单独维护的新预设。</span>
              </span>
            </button>
          </div>
        ) : null}

        {target === "new" ? (
          <label className="wb-field">
            <span className="wb-lbl">预设名称</span>
            <input
              ref={nameRef}
              className="wb-input"
              value={name}
              placeholder={suggestedName}
              aria-label="预设名称"
              data-autofocus={currentPreset ? undefined : ""}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !trimmed) return;
                event.preventDefault();
                submit();
              }}
            />
            <span className={cx("wb-hint", duplicate && "wb-ps-warn")}>
              {duplicate
                ? `已经有一条叫「${duplicate.name}」的预设，保存后会出现两条同名的。`
                : "默认名称会按 配置1 / 配置2 / 配置3 自动递增。"}
            </span>
          </label>
        ) : null}

        <PresetProfileField
          profiles={profiles}
          activeProfileId={activeProfileId}
          value={profileId}
          onChange={setProfileId}
        />

        <div className="wb-ps-sum">
          <span className="wb-lbl">会记下这些参数</span>
          <PresetRowList rows={rows} />
          <span className="wb-hint">提示词、参考图和 Seed 不会存进预设。</span>
        </div>
      </div>
    </WbDialog>
  );
}

// 「绑定渠道」下拉：选了渠道以后，应用这条预设时顺便把出图渠道切过去。
// 存为预设和预设管理两个弹窗共用。
export function PresetProfileField({
  profiles,
  activeProfileId,
  value,
  onChange,
}: {
  profiles: ReadonlyArray<{ id: string; name: string }>;
  activeProfileId: string;
  value: string;
  onChange: (next: string) => void;
}) {
  // 绑的渠道已经被删掉了：留一个选项，不然下拉会显示成「不绑定」，看起来像自己改了。
  const missing = !!value && !profiles.some((profile) => profile.id === value);
  return (
    <label className="wb-field">
      <span className="wb-lbl">绑定渠道</span>
      <span className="wb-sel">
        <select
          className="wb-select"
          aria-label="绑定渠道"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">不绑定</option>
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {(profile.name.trim() || "未命名渠道") + (profile.id === activeProfileId ? "（当前）" : "")}
            </option>
          ))}
          {missing ? <option value={value}>绑定的渠道已删除</option> : null}
        </select>
        <ChevronDown className="wb-xs" aria-hidden="true" />
      </span>
      <span className="wb-hint">
        {value && !missing
          ? "应用这条预设时会同时切到这个渠道。"
          : "不绑定时只应用参数，出图渠道保持不变。"}
      </span>
    </label>
  );
}
