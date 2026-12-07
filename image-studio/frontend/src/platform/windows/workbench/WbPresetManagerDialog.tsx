import { useMemo, useRef, useState } from "react";
import type React from "react";
import { ChevronDown, FolderCog, Pencil, Plus, Trash2 } from "lucide-react";
import { STYLE_CHIPS } from "../../../components/panel/panelOptions";
import {
  OUTPUT_FORMAT_OPTIONS,
  SIZE_OPTIONS,
  type OutputFormatValue,
  type Preset,
  type QualityValue,
  type SizeValue,
} from "../../../types/domain";
import { wbConfirm } from "./WbConfirm";
import { WbDialog } from "./WbDialog";
import { qualityTierLabel } from "./WbInspectorFields";
import { PresetProfileField, PresetRowList, presetExtraRows, presetSummaryLine } from "./WbPresetSaveDialog";
import { cx } from "./wbPrimitives";
import "./wb-preset-dialogs.css";
import "./wb-preset-bind.css";

// 管理器里能改的字段，和旧的预设管理弹窗一样；其余参数原样保留。
type Draft = {
  size: SizeValue;
  quality: QualityValue;
  outputFormat: OutputFormatValue;
  batchCount: number;
  styleTag: string;
  // 绑定的出图渠道，"" = 不绑定。
  profileId: string;
};

type Option = { value: string; label: string };

const BATCH_COUNT_OPTIONS = [1, 2, 4, 6, 8, 9] as const;
// 和参数面板的质量档位用同一套说法；standard / hd 是 dall-e 专属的两档，
// 沿用旧预设管理弹窗的叫法。
const QUALITY_TIERS: QualityValue[] = ["auto", "low", "medium", "high", "xhigh", "max"];
const EXTRA_QUALITY_LABELS: Array<{ value: QualityValue; label: string }> = [
  { value: "standard", label: "标准" },
  { value: "hd", label: "HD" },
];

function draftOf(preset: Preset): Draft {
  return {
    size: preset.size,
    quality: preset.quality,
    outputFormat: preset.outputFormat ?? "png",
    batchCount: preset.batchCount,
    styleTag: preset.styleTag ?? "",
    profileId: preset.profileId ?? "",
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return a.size === b.size
    && a.quality === b.quality
    && a.outputFormat === b.outputFormat
    && a.batchCount === b.batchCount
    && a.styleTag === b.styleTag
    && a.profileId === b.profileId;
}

export type WbPresetManagerDialogProps = {
  presets: Preset[];
  // store 里当前生效的预设。
  selectedPresetId: string | null;
  // 能绑定的出图渠道，和当前选中的那个。
  profiles: ReadonlyArray<{ id: string; name: string }>;
  activeProfileId: string;
  onClose: () => void;
  onApply: (id: string) => void;
  onUpdate: (id: string, patch: Partial<Omit<Preset, "id">>) => boolean;
  onDelete: (id: string) => void;
  // 一条预设都没有时的「存为预设」：关掉管理器，打开保存弹窗。
  onCreate: () => void;
};

// 预设管理：左边列表，右边选中预设的参数清单。改动先存在草稿里，按「保存修改」
// 才写回 store，和旧弹窗一样一条条独立保存。只在打开期间挂载。
export function WbPresetManagerDialog({
  presets,
  selectedPresetId,
  profiles,
  activeProfileId,
  onClose,
  onApply,
  onUpdate,
  onDelete,
  onCreate,
}: WbPresetManagerDialogProps) {
  const [cursor, setCursor] = useState<string | null>(selectedPresetId ?? presets[0]?.id ?? null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  // Escape removes the focused input, and Chromium fires blur on removal; this
  // keeps that blur from saving the name the user just abandoned.
  const renameCancelledRef = useRef(false);
  const rowsRef = useRef(new Map<string, HTMLButtonElement>());

  const current = presets.find((preset) => preset.id === cursor) ?? null;
  const saved = current ? draftOf(current) : null;
  const draft = current ? drafts[current.id] : undefined;
  const view = draft ?? saved;
  const dirty = !!(draft && saved && !sameDraft(draft, saved));

  // 预设里存着的尺寸可能不在内置列表里（精确尺寸、自定义比例），补进下拉。
  const sizeOptions = useMemo(() => {
    const entries: Option[] = SIZE_OPTIONS.map((item) => ({ value: item.value, label: item.label }));
    for (const preset of presets) {
      if (entries.some((item) => item.value === preset.size)) continue;
      entries.push({ value: preset.size, label: preset.size === "auto" ? "自动 auto" : preset.size });
    }
    return entries;
  }, [presets]);

  const qualityOptions = useMemo(() => {
    const entries: Option[] = [
      ...QUALITY_TIERS.map((value) => ({ value, label: qualityTierLabel(value) })),
      ...EXTRA_QUALITY_LABELS,
    ];
    for (const preset of presets) {
      if (entries.some((item) => item.value === preset.quality)) continue;
      entries.push({ value: preset.quality, label: preset.quality });
    }
    return entries;
  }, [presets]);

  const formatOptions = useMemo(() => {
    const entries: Option[] = OUTPUT_FORMAT_OPTIONS.map((item) => ({ value: item.value, label: item.label }));
    for (const preset of presets) {
      const format = preset.outputFormat ?? "png";
      if (entries.some((item) => item.value === format)) continue;
      entries.push({ value: format, label: format.toUpperCase() });
    }
    return entries;
  }, [presets]);

  const styleOptions = useMemo(() => {
    const entries: Option[] = [
      { value: "", label: "默认风格" },
      ...STYLE_CHIPS.map((style) => ({ value: style.id, label: style.label })),
    ];
    for (const preset of presets) {
      const tag = preset.styleTag ?? "";
      if (entries.some((item) => item.value === tag)) continue;
      entries.push({ value: tag, label: tag });
    }
    return entries;
  }, [presets]);

  const batchOptions = useMemo(() => {
    const counts = new Set<number>(BATCH_COUNT_OPTIONS);
    for (const preset of presets) {
      if (Number.isInteger(preset.batchCount) && preset.batchCount > 0) counts.add(preset.batchCount);
    }
    return [...counts].sort((a, b) => a - b).map((count) => ({ value: String(count), label: `${count} 张` }));
  }, [presets]);

  function select(id: string) {
    setCursor(id);
    setRenaming(false);
  }

  function patchDraft(next: Partial<Draft>) {
    if (!current || !view) return;
    setDrafts((all) => ({ ...all, [current.id]: { ...view, ...next } }));
  }

  function dropDraft(id: string) {
    setDrafts((all) => {
      if (!(id in all)) return all;
      const next = { ...all };
      delete next[id];
      return next;
    });
  }

  function saveDraft() {
    if (!current || !draft) return;
    const ok = onUpdate(current.id, {
      size: draft.size,
      quality: draft.quality,
      outputFormat: draft.outputFormat ?? "png",
      batchCount: draft.batchCount,
      styleTag: draft.styleTag,
      profileId: draft.profileId,
    });
    if (ok) dropDraft(current.id);
  }

  function startRename() {
    if (!current) return;
    renameCancelledRef.current = false;
    setRenameDraft(current.name);
    setRenaming(true);
  }

  // 空名字当取消处理：store 的 updatePreset 本来也会拒掉空名字。
  function commitRename() {
    setRenaming(false);
    if (renameCancelledRef.current) return;
    if (!current) return;
    const next = renameDraft.trim();
    if (!next || next === current.name) return;
    onUpdate(current.id, { name: next });
  }

  async function removePreset(preset: Preset) {
    const ok = await wbConfirm({
      title: "删除预设",
      message: `确定删除预设「${preset.name}」吗?`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    const index = presets.findIndex((item) => item.id === preset.id);
    const neighbour = presets[index + 1] ?? presets[index - 1] ?? null;
    setRenaming(false);
    dropDraft(preset.id);
    onDelete(preset.id);
    setCursor(neighbour?.id ?? null);
    // 删掉的那行连着焦点一起消失了，挪到接替它的那一行上。
    if (neighbour) window.requestAnimationFrame(() => rowsRef.current.get(neighbour.id)?.focus());
  }

  // 上下键挪选中行，Enter 直接应用。
  function onListKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (presets.length === 0) return;
    event.preventDefault();
    const index = presets.findIndex((preset) => preset.id === cursor);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex = index < 0 ? 0 : Math.min(presets.length - 1, Math.max(0, index + step));
    const next = presets[nextIndex];
    if (!next) return;
    select(next.id);
    rowsRef.current.get(next.id)?.focus();
  }

  const empty = presets.length === 0;

  return (
    <WbDialog
      open
      onClose={onClose}
      title="预设管理"
      subtitle="这里可以修改预设名称和常用参数。未展示的高级参数会原样保留。"
      icon={<FolderCog />}
      width={720}
      height={560}
      surface="window"
      bodyClassName={cx("wb-pm-body", empty && "is-empty")}
      footerStart={<span>{empty ? "还没有预设" : `已保存 ${presets.length} 条`}</span>}
      footer={<button type="button" className="wb-btn-primary is-plain" onClick={onClose}>关闭</button>}
    >
      {empty ? (
        <div className="wb-pm-empty">
          <FolderCog aria-hidden="true" />
          <b>还没有任何预设</b>
          <span>先把参数调好，再存成一条预设，之后一键切换。</span>
          <button type="button" className="wb-btn-primary is-plain" data-autofocus="" onClick={onCreate}>
            <Plus className="wb-sm" />存为预设
          </button>
        </div>
      ) : (
        <>
          <div className="wb-pm-side">
            <div className="wb-pm-side-head">
              <span className="wb-lbl">预设</span>
              <button
                type="button"
                className="wb-icon-btn is-sm"
                aria-label="存为预设"
                data-tip="存为预设|把当前参数保存下来"
                onClick={onCreate}
              >
                <Plus className="wb-sm" />
              </button>
            </div>
            <div className="wb-pm-list wb-scroll" onKeyDown={onListKeyDown}>
              {presets.map((preset) => {
                const presetDraft = drafts[preset.id];
                const changed = !!presetDraft && !sameDraft(presetDraft, draftOf(preset));
                return (
                  <button
                    key={preset.id}
                    type="button"
                    ref={(node) => {
                      if (node) rowsRef.current.set(preset.id, node);
                      else rowsRef.current.delete(preset.id);
                    }}
                    className="wb-pm-i"
                    aria-current={preset.id === cursor}
                    data-autofocus={preset.id === cursor ? "" : undefined}
                    onClick={() => select(preset.id)}
                    onDoubleClick={() => onApply(preset.id)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      select(preset.id);
                      onApply(preset.id);
                    }}
                  >
                    <span className="wb-pm-i-text">
                      <span className="wb-pm-i-n">{preset.name || "未命名预设"}</span>
                      <span className="wb-pm-i-s">{presetSummaryLine(preset)}</span>
                    </span>
                    {changed ? (
                      <span className="wb-pm-dot" role="img" aria-label="有未保存的修改" data-tip="有未保存的修改" />
                    ) : null}
                    {preset.id === selectedPresetId ? <span className="wb-tag is-accent">已选</span> : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="wb-pm-main wb-scroll">
            {current && view ? (
              <>
                <div className="wb-pm-top">
                  {renaming ? (
                    <input
                      className="wb-input"
                      value={renameDraft}
                      autoFocus
                      aria-label="预设名称"
                      onChange={(event) => setRenameDraft(event.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitRename();
                        }
                        // 弹窗自己也听 Escape，这里要拦住，不然整个弹窗会关掉。
                        if (event.key === "Escape") {
                          event.stopPropagation();
                          renameCancelledRef.current = true;
                          setRenaming(false);
                        }
                      }}
                    />
                  ) : (
                    <h3 className="wb-pm-name">{current.name || "未命名预设"}</h3>
                  )}
                  {current.id === selectedPresetId ? <span className="wb-tag is-accent">已选</span> : null}
                </div>
                <span className="wb-hint">{current.id === selectedPresetId ? "当前选中的预设" : "可单独编辑并保存"}</span>

                <div className="wb-pm-acts">
                  <button type="button" className="wb-btn-primary is-plain" onClick={() => onApply(current.id)}>应用</button>
                  <button type="button" className="wb-btn" disabled={renaming} onClick={startRename}>
                    <Pencil className="wb-sm" />重命名
                  </button>
                  <button type="button" className="wb-btn is-danger" onClick={() => void removePreset(current)}>
                    <Trash2 className="wb-sm" />删除
                  </button>
                </div>

                <div className="wb-pm-card">
                  <PmField
                    label="尺寸"
                    value={view.size}
                    options={sizeOptions}
                    onChange={(next) => patchDraft({ size: next as SizeValue })}
                  />
                  <PmField
                    label="质量"
                    value={view.quality}
                    options={qualityOptions}
                    onChange={(next) => patchDraft({ quality: next as QualityValue })}
                  />
                  <PmField
                    label="输出格式"
                    value={view.outputFormat}
                    options={formatOptions}
                    onChange={(next) => patchDraft({ outputFormat: next as OutputFormatValue })}
                  />
                  <PmField
                    label="风格"
                    value={view.styleTag}
                    options={styleOptions}
                    onChange={(next) => patchDraft({ styleTag: next })}
                  />
                  <PmField
                    label="出图张数"
                    value={String(view.batchCount)}
                    options={batchOptions}
                    onChange={(next) => patchDraft({ batchCount: Number(next) })}
                  />
                </div>

                <div className="wb-pm-bind">
                  <PresetProfileField
                    profiles={profiles}
                    activeProfileId={activeProfileId}
                    value={view.profileId}
                    onChange={(next) => patchDraft({ profileId: next })}
                  />
                </div>

                <div className="wb-pm-save">
                  {dirty ? <span className="wb-hint">有未保存的修改</span> : null}
                  {dirty ? (
                    <button type="button" className="wb-btn-ghost" onClick={() => dropDraft(current.id)}>还原</button>
                  ) : null}
                  <button type="button" className="wb-btn" disabled={!dirty} onClick={saveDraft}>保存修改</button>
                </div>

                <PresetExtras preset={current} view={view} />
              </>
            ) : (
              <div className="wb-pm-none">在左边选一条预设</div>
            )}
          </div>
        </>
      )}
    </WbDialog>
  );
}

// 不在上面下拉里的参数：按当前草稿叠一遍，只读展示。
function PresetExtras({ preset, view }: { preset: Preset; view: Draft }) {
  const rows = presetExtraRows({ ...preset, ...view });
  if (rows.length === 0) return null;
  return (
    <>
      <span className="wb-lbl wb-pm-sec">其他参数（原样保留）</span>
      <PresetRowList rows={rows} />
    </>
  );
}

function PmField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (next: string) => void;
}) {
  return (
    <div className="wb-pm-f">
      <span className="wb-lbl">{label}</span>
      <span className="wb-sel">
        <select
          className="wb-select"
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
        <ChevronDown className="wb-xs" aria-hidden="true" />
      </span>
    </div>
  );
}
