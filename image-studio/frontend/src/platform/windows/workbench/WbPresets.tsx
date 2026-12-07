import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import {
  findMatchingPresetId,
  nextDefaultPresetName,
  normalizeSelectedPresetId,
  pickPresetStateSnapshot,
  presetBoundProfile,
  presetProfileLabel,
} from "../../../lib/presets";
import { formatSizeValue } from "../../../components/panel/sizeCapabilities";
import type { StudioState } from "../../../state/studioStore.types";
import { useStudioFields } from "../../../state/useStudioFields";
import type { Preset } from "../../../types/domain";
import { qualityTierLabel } from "./WbInspectorFields";
import "./wb-preset-bind.css";

// 两个弹窗都只在打开时才加载，别压进参数面板的首屏。
const WbPresetSaveDialog = lazy(() => import("./WbPresetSaveDialog").then((module) => ({ default: module.WbPresetSaveDialog })));
const WbPresetManagerDialog = lazy(() => import("./WbPresetManagerDialog").then((module) => ({ default: module.WbPresetManagerDialog })));

// Only the snapshot fields presets compare, plus the preset list and actions.
const PRESET_FIELDS = [
  "presets", "selectedPresetId",
  "size", "quality", "outputFormat", "frameCount", "frameDurationMs",
  "negativePrompt", "background", "outputCompression", "inputFidelity",
  "imageStyle", "moderation", "batchCount", "styleTag", "editAutoAspectResolution",
  "profiles", "activeProfileId",
  "setField", "savePreset", "overwritePreset", "updatePreset", "applyPreset", "deletePreset",
] as const satisfies ReadonlyArray<keyof StudioState>;

function describePreset(preset: Preset): string {
  const size = preset.editAutoAspectResolution
    ? `按源图 ${preset.editAutoAspectResolution.toUpperCase()}`
    : formatSizeValue(preset.size);
  return `${size} · ${qualityTierLabel(preset.quality)}`;
}

// Pinned to the bottom of the inspector, so the left column never ends in an
// empty corner.
export function WbPresets() {
  const state = useStudioFields(PRESET_FIELDS);
  const {
    presets, selectedPresetId, profiles, activeProfileId,
    setField, savePreset, overwritePreset, updatePreset, applyPreset, deletePreset,
  } = state;
  const [managerOpen, setManagerOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const snapshot = pickPresetStateSnapshot(state);
  const matchedPresetId = findMatchingPresetId(presets, snapshot);
  const normalizedSelectedPresetId = normalizeSelectedPresetId(presets, selectedPresetId);
  const selectedPreset = presets.find((preset) => preset.id === normalizedSelectedPresetId) ?? null;
  const currentPreset = selectedPreset ?? presets.find((preset) => preset.id === matchedPresetId) ?? null;
  const suggestedName = useMemo(() => nextDefaultPresetName(presets), [presets]);

  // Forget a selected id whose preset is gone.
  useEffect(() => {
    if (normalizedSelectedPresetId === selectedPresetId) return;
    setField("selectedPresetId", normalizedSelectedPresetId);
  }, [normalizedSelectedPresetId, selectedPresetId, setField]);

  function applySelectedPreset(id: string) {
    setField("selectedPresetId", id);
    applyPreset(id);
  }

  // 参数一样还不够：绑了渠道的预设，出图渠道也得是它才算「正在用」，不然高亮会让人
  // 以为已经切过去了。绑定的渠道删掉了就只看参数（反正也切不过去）。
  function presetInUse(preset: Preset): boolean {
    if (preset.id !== normalizedSelectedPresetId && preset.id !== matchedPresetId) return false;
    const bound = presetBoundProfile(preset, profiles);
    return !bound || bound.id === activeProfileId;
  }

  const saveChip = (
    <button
      type="button"
      className="wb-chip"
      data-tip="存为预设|把当前参数保存下来"
      onClick={() => setSaveOpen(true)}
    >
      <Plus className="wb-xs" />存为预设
    </button>
  );

  return (
    <div className="wb-presets">
      <div className="wb-presets-head">
        <span className="wb-lbl">预设</span>
        <button type="button" className="wb-link" onClick={() => setManagerOpen(true)}>管理</button>
      </div>
      {presets.length > 0 ? (
        <div className="wb-presets-list">
          {presets.map((preset) => {
            const channel = presetProfileLabel(preset, profiles);
            return (
              <button
                key={preset.id}
                type="button"
                className="wb-chip"
                aria-pressed={presetInUse(preset)}
                data-tip={`${preset.name}|${describePreset(preset)}${channel ? ` · 渠道 ${channel}` : ""}`}
                onClick={() => applySelectedPreset(preset.id)}
              >
                {preset.name}
                {channel ? <span className="wb-preset-ch">{channel}</span> : null}
              </button>
            );
          })}
          {saveChip}
        </div>
      ) : (
        <>
          <span className="wb-presets-empty">把常用参数存成预设，一键切换</span>
          <div className="wb-presets-list">{saveChip}</div>
        </>
      )}

      {saveOpen ? (
        <Suspense fallback={null}>
          <WbPresetSaveDialog
            snapshot={snapshot}
            presets={presets}
            currentPreset={currentPreset ? { id: currentPreset.id, name: currentPreset.name } : null}
            suggestedName={suggestedName}
            profiles={profiles}
            activeProfileId={activeProfileId}
            onClose={() => setSaveOpen(false)}
            onOverwrite={(id, profileId) => overwritePreset(id, profileId)}
            onSaveAsNew={(name, profileId) => {
              const id = savePreset(name, profileId);
              if (id) setField("selectedPresetId", id);
              return id;
            }}
          />
        </Suspense>
      ) : null}

      {managerOpen ? (
        <Suspense fallback={null}>
          <WbPresetManagerDialog
            presets={presets}
            selectedPresetId={normalizedSelectedPresetId}
            profiles={profiles}
            activeProfileId={activeProfileId}
            onClose={() => setManagerOpen(false)}
            onApply={applySelectedPreset}
            onUpdate={(id, patch) => updatePreset(id, patch)}
            onDelete={(id) => {
              if (normalizedSelectedPresetId === id) setField("selectedPresetId", null);
              deletePreset(id);
            }}
            onCreate={() => {
              setManagerOpen(false);
              setSaveOpen(true);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
