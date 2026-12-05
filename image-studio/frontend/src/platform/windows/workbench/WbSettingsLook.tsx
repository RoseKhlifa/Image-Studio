import { Palette, ZoomIn } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import type { ThemeMode } from "../../../types/domain";
import { systemAppearanceHint } from "../../index";
import { SettingCard, SettingSelect, SettingsGroup, SettingsPage, type SettingSelectOption } from "./WbSettingsKit";
import { Seg, type SegOption } from "./wbPrimitives";

const THEME_OPTIONS: ReadonlyArray<SettingSelectOption<ThemeMode>> = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

const FONT_SCALES = [0.85, 1, 1.15];
const FONT_SCALE_OPTIONS: ReadonlyArray<SegOption<number>> = [
  { value: 0.85, label: "小" },
  { value: 1, label: "中" },
  { value: 1.15, label: "大" },
];

// 外观：主题和界面字号。
export function WbSettingsLook({ hidden }: { hidden?: boolean }) {
  const { theme, fontScale } = useStudioFields(["theme", "fontScale"]);
  const scale = FONT_SCALES.find((value) => Math.abs(fontScale - value) < 0.01) ?? null;

  return (
    <SettingsPage hidden={hidden}>
      <SettingsGroup>
        <SettingCard icon={<Palette />} title="主题" description={systemAppearanceHint}>
          <SettingSelect
            label="主题"
            value={theme}
            options={THEME_OPTIONS}
            onChange={(value) => useStudioStore.getState().setTheme(value)}
          />
        </SettingCard>

        <SettingCard icon={<ZoomIn />} title="界面字号" description={`整体缩放文字和控件 · 当前 ${Math.round(fontScale * 100)}%`}>
          <Seg
            size="sm"
            ariaLabel="界面字号"
            value={scale}
            options={FONT_SCALE_OPTIONS}
            onChange={(value) => useStudioStore.getState().setFontScale(value)}
          />
        </SettingCard>
      </SettingsGroup>
    </SettingsPage>
  );
}
