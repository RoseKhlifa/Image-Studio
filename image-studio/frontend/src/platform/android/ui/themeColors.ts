/**
 * Theme colors for the Android chat UI. Ink is the default; the others are
 * muted tones so buttons never compete with the artwork. Each preset carries
 * a light and a dark variant because a dark surface needs a lighter tone.
 */
export type ThemeColorId = "ink" | "mist" | "pine" | "ochre" | "wine" | "dusk" | "slate" | "custom";

export type ThemeTone = { color: string; on: string; soft: string; ink: string };
export type ThemeColor = { id: ThemeColorId; name: string; light: ThemeTone; dark: ThemeTone };

const tone = (color: string, on: string, soft: string, ink: string): ThemeTone => ({ color, on, soft, ink });

export const THEME_COLORS: readonly ThemeColor[] = [
  { id: "ink", name: "墨黑", light: tone("#15151c", "#ffffff", "rgba(21,21,28,.07)", "#15151c"), dark: tone("#f2f2f6", "#111116", "rgba(255,255,255,.09)", "#f2f2f6") },
  { id: "mist", name: "雾蓝", light: tone("#3d5a80", "#ffffff", "rgba(61,90,128,.10)", "#2f4868"), dark: tone("#9db7d8", "#10161f", "rgba(157,183,216,.14)", "#b9cde6") },
  { id: "pine", name: "松绿", light: tone("#2f6352", "#ffffff", "rgba(47,99,82,.10)", "#244e40"), dark: tone("#8fc2ae", "#0d1a15", "rgba(143,194,174,.14)", "#b0d6c7") },
  { id: "ochre", name: "赭石", light: tone("#8c5a3c", "#ffffff", "rgba(140,90,60,.10)", "#704630"), dark: tone("#d6a888", "#1c130d", "rgba(214,168,136,.14)", "#e6c2a8") },
  { id: "wine", name: "酒红", light: tone("#7d3445", "#ffffff", "rgba(125,52,69,.10)", "#642936"), dark: tone("#d79aa8", "#1d0f13", "rgba(215,154,168,.14)", "#e8b9c4") },
  { id: "dusk", name: "黛紫", light: tone("#55497f", "#ffffff", "rgba(85,73,127,.10)", "#443a68"), dark: tone("#b0a6d8", "#15121f", "rgba(176,166,216,.14)", "#c8c0e6") },
  { id: "slate", name: "灰岩", light: tone("#5c6168", "#ffffff", "rgba(92,97,104,.10)", "#474b51"), dark: tone("#b4b9c0", "#141518", "rgba(180,185,192,.14)", "#cdd1d6") },
];

export const DEFAULT_THEME_COLOR: ThemeColorId = "ink";
const STORAGE_KEY = "gptcodex.android.themeColor";

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function parseHex(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toHex([r, g, b]: [number, number, number]) {
  return "#" + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
}

/** Relative luminance per WCAG 2.x. */
export function luminance(hex: string) {
  const rgb = parseHex(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mix(hex: string, target: string, amount: number) {
  const a = parseHex(hex), b = parseHex(target);
  if (!a || !b) return hex;
  const t = clamp01(amount);
  return toHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
}

function soft(hex: string, alpha: number) {
  const rgb = parseHex(hex) ?? [21, 21, 28];
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
}

/**
 * Builds light and dark tones from a user-picked color. The light tone is
 * darkened until white text on it reaches 4.5:1; the dark tone is lightened
 * until it reaches 4.5:1 against the dark surface.
 */
export function customTheme(hex: string): ThemeColor {
  const base = parseHex(hex) ? hex : "#15151c";
  let light = base;
  for (let step = 0; step < 20 && contrast(light, "#ffffff") < 4.5; step++) light = mix(light, "#000000", 0.08);
  let dark = mix(base, "#ffffff", 0.35);
  for (let step = 0; step < 20 && contrast(dark, "#16161c") < 4.5; step++) dark = mix(dark, "#ffffff", 0.08);
  return {
    id: "custom",
    name: "自己调",
    light: tone(light, "#ffffff", soft(light, 0.1), mix(light, "#000000", 0.15)),
    dark: tone(dark, "#111116", soft(dark, 0.14), mix(dark, "#ffffff", 0.2)),
  };
}

export type StoredThemeColor = { id: ThemeColorId; custom?: string };

export function readThemeColor(): StoredThemeColor {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { id: DEFAULT_THEME_COLOR };
    const value = JSON.parse(raw) as StoredThemeColor;
    if (value.id === "custom" && value.custom && parseHex(value.custom)) return { id: "custom", custom: value.custom };
    if (THEME_COLORS.some(t => t.id === value.id)) return { id: value.id };
  } catch {
    // A broken value falls back to the default.
  }
  return { id: DEFAULT_THEME_COLOR };
}

export function writeThemeColor(value: StoredThemeColor) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Storage full or unavailable: the color still applies for this session.
  }
}

export function resolveThemeColor(value: StoredThemeColor): ThemeColor {
  if (value.id === "custom" && value.custom) return customTheme(value.custom);
  return THEME_COLORS.find(t => t.id === value.id) ?? THEME_COLORS[0];
}

/** Writes the tone variables onto an element (the html root, or a preview box). */
export function applyThemeColor(theme: ThemeColor, target: HTMLElement, dark: boolean) {
  const t = dark ? theme.dark : theme.light;
  target.style.setProperty("--isc-t", t.color);
  target.style.setProperty("--isc-t-on", t.on);
  target.style.setProperty("--isc-t-soft", t.soft);
  target.style.setProperty("--isc-t-ink", t.ink);
}

export function clearThemeColor(target: HTMLElement) {
  for (const name of ["--isc-t", "--isc-t-on", "--isc-t-soft", "--isc-t-ink"]) target.style.removeProperty(name);
}
