import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import {
  findMatchingPresetId,
  nextDefaultPresetName,
  normalizeSelectedPresetId,
  pickPresetStateSnapshot,
} from "../../../lib/presets";
import { PresetManagerModal } from "../../../components/panel/PresetManagerModal";
import { PresetSaveModal } from "../../../components/panel/PresetSaveModal";
import { formatSizeValue } from "../../../components/panel/sizeCapabilities";
import type { StudioState } from "../../../state/studioStore.types";
import { useStudioFields } from "../../../state/useStudioFields";
import type { Preset } from "../../../types/domain";
import { qualityTierLabel } from "./WbInspectorFields";

// Only the snapshot fields presets compare, plus the preset list and actions.
const PRESET_FIELDS = [
  "presets", "selectedPresetId",
  "size", "quality", "outputFormat", "frameCount", "frameDurationMs",
  "negativePrompt", "background", "outputCompression", "inputFidelity",
  "imageStyle", "moderation", "batchCount", "styleTag", "editAutoAspectResolution",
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
  const { presets, selectedPresetId, setField, savePreset, overwritePreset, updatePreset, applyPreset, deletePreset } = state;
  const [managerOpen, setManagerOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const matchedPresetId = findMatchingPresetId(presets, pickPresetStateSnapshot(state));
  const normalizedSelectedPresetId = normalizeSelectedPresetId(presets, selectedPresetId);
  const selectedPreset = presets.find((preset) => preset.id === normalizedSelectedPresetId) ?? null;
  const currentPreset = selectedPreset ?? presets.find((preset) => preset.id === matchedPresetId) ?? null;
  const suggestedName = useMemo(() => nextDefaultPresetName(presets), [presets]);

  // Forget a selected id whose preset is gone.
  useEffect(() => {
    if (normalizedSelectedPresetId === selectedPresetId) return;
    setField("selectedPresetId", normalizedSelectedPresetId);
  }, [normalizedSelectedPresetId, selectedPresetId, setField]);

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
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="wb-chip"
              aria-pressed={preset.id === normalizedSelectedPresetId || preset.id === matchedPresetId}
              data-tip={`${preset.name}|${describePreset(preset)}`}
              onClick={() => {
                setField("selectedPresetId", preset.id);
                applyPreset(preset.id);
              }}
            >
              {preset.name}
            </button>
          ))}
          {saveChip}
        </div>
      ) : (
        <>
          <span className="wb-presets-empty">把常用参数存成预设，一键切换</span>
          <div className="wb-presets-list">{saveChip}</div>
        </>
      )}

      <PresetSaveModal
        open={saveOpen}
        mode="save-current"
        currentPreset={currentPreset ? { id: currentPreset.id, name: currentPreset.name } : null}
        suggestedName={suggestedName}
        onClose={() => setSaveOpen(false)}
        onOverwritePreset={(id) => overwritePreset(id)}
        onSaveAsNewPreset={(name) => {
          const id = savePreset(name);
          if (id) setField("selectedPresetId", id);
          return id;
        }}
      />

      <PresetManagerModal
        open={managerOpen}
        presets={presets}
        selectedPresetId={normalizedSelectedPresetId}
        onClose={() => setManagerOpen(false)}
        onDeletePreset={(id) => {
          if (normalizedSelectedPresetId === id) setField("selectedPresetId", null);
          deletePreset(id);
        }}
        onUpdatePreset={(id, patch) => updatePreset(id, patch)}
      />
    </div>
  );
}
