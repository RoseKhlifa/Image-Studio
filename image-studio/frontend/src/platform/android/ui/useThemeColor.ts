import { useCallback, useEffect, useState } from "react";
import { useStudioStore } from "../../../state/studioStore";
import {
  applyThemeColor, readThemeColor, resolveThemeColor, writeThemeColor, type StoredThemeColor,
} from "./themeColors";

const listeners = new Set<(value: StoredThemeColor) => void>();

/** The chosen theme color, shared by the shell and the appearance settings. */
export function useThemeColor() {
  const [value, setValue] = useState<StoredThemeColor>(() => readThemeColor());
  useEffect(() => {
    listeners.add(setValue);
    return () => { listeners.delete(setValue); };
  }, []);
  const choose = useCallback((next: StoredThemeColor) => {
    writeThemeColor(next);
    for (const listener of listeners) listener(next);
  }, []);
  return [value, choose] as const;
}

/** Keeps the root color variables in step with the theme color and light or dark mode. */
export function useApplyThemeColor() {
  const [value] = useThemeColor();
  const theme = useStudioStore(s => s.theme);
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => applyThemeColor(resolveThemeColor(value), root, root.classList.contains("dark"));
    apply();
    // The store toggles html.dark for system theme changes as well.
    const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(apply);
    observer?.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer?.disconnect();
  }, [value, theme]);
}
