// 「导出…」用到的纯逻辑：选项清洗、尺寸换算、文件名后缀，以及上次用的设置。
// 真正的解码 / 缩放 / 编码在 WbExportDialog 里用 canvas 做（要 DOM）。

export type ExportFormat = "origin" | "jpeg" | "webp" | "png";
// 实际编出来的格式，"origin" 落到原图的格式上。
export type ExportEncodeFormat = "jpeg" | "webp" | "png";

export type ExportSettings = {
  format: ExportFormat;
  // 1–100，只有 JPEG / WebP 用得上。
  quality: number;
  // 最长边上限，0 = 不限。
  maxEdge: number;
};

export type ExportPixelSize = {
  width: number;
  height: number;
};

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = { format: "origin", quality: 85, maxEdge: 0 };
// 「不限 / 2048 / 1080」三个常用档，其他值当成自定义。
export const EXPORT_MAX_EDGE_PRESETS = [0, 2048, 1080] as const;
export const MIN_EXPORT_EDGE = 16;
// canvas 本身在各平台都有上限，自定义值别填到离谱。
export const MAX_EXPORT_EDGE = 8192;
export const MIN_EXPORT_QUALITY = 1;
export const MAX_EXPORT_QUALITY = 100;

const EXPORT_SETTINGS_KEY = "image-studio.export.settings";

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function normalizeExportFormat(value: unknown): ExportFormat {
  return value === "jpeg" || value === "webp" || value === "png" ? value : "origin";
}

export function normalizeExportSettings(raw: unknown): ExportSettings {
  const source = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const maxEdgeRaw = typeof source.maxEdge === "number" ? source.maxEdge : Number(source.maxEdge);
  // 0（不限）要留着，其他值夹到允许区间里。
  const maxEdge = !Number.isFinite(maxEdgeRaw) || maxEdgeRaw <= 0
    ? 0
    : clampInt(maxEdgeRaw, MIN_EXPORT_EDGE, MAX_EXPORT_EDGE, 0);
  return {
    format: normalizeExportFormat(source.format),
    quality: clampInt(source.quality, MIN_EXPORT_QUALITY, MAX_EXPORT_QUALITY, DEFAULT_EXPORT_SETTINGS.quality),
    maxEdge,
  };
}

// 原图的格式：优先看存盘路径的后缀，其次看记录里的 outputFormat。
export function exportSourceFormat(
  item: { savedPath?: string | null; outputFormat?: string | null } | null | undefined,
): string {
  const fromPath = String(item?.savedPath ?? "").toLowerCase().match(/\.([a-z0-9]+)$/);
  const raw = (fromPath ? fromPath[1] : String(item?.outputFormat ?? "")).toLowerCase().trim();
  if (raw === "jpg") return "jpeg";
  return raw || "png";
}

// 「原格式」落到真正能编的三种上；认不出来的一律按 PNG 编。
export function resolveExportFormat(format: ExportFormat, sourceFormat: string): ExportEncodeFormat {
  if (format !== "origin") return format;
  const source = sourceFormat.toLowerCase();
  if (source === "jpeg" || source === "jpg") return "jpeg";
  if (source === "webp") return "webp";
  return "png";
}

export function exportMimeType(format: ExportEncodeFormat): string {
  return format === "jpeg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png";
}

export function exportExtension(format: ExportEncodeFormat): string {
  return format === "jpeg" ? "jpg" : format;
}

// 只有 JPEG 和 WebP 吃质量参数，PNG 是无损的。
export function exportUsesQuality(format: ExportEncodeFormat): boolean {
  return format === "jpeg" || format === "webp";
}

// 文件名的后缀跟着格式变，原来没有后缀就直接加一个。
export function exportFileName(sourceName: string, format: ExportEncodeFormat): string {
  const extension = exportExtension(format);
  const name = String(sourceName ?? "").trim() || "image";
  const base = name.replace(/\.[a-z0-9]+$/i, "");
  return `${base || "image"}.${extension}`;
}

// 等比缩到最长边不超过上限；只缩不放，0 表示不限。
export function scaleToMaxEdge(width: number, height: number, maxEdge: number): ExportPixelSize {
  const w = Math.max(1, Math.round(Number(width) || 0));
  const h = Math.max(1, Math.round(Number(height) || 0));
  const limit = Number(maxEdge) || 0;
  const longest = Math.max(w, h);
  if (limit <= 0 || longest <= limit) return { width: w, height: h };
  const ratio = limit / longest;
  return {
    width: Math.max(1, Math.round(w * ratio)),
    height: Math.max(1, Math.round(h * ratio)),
  };
}

// 这张图能不能走「导出…」；不能就返回一句原因（显示在菜单项右边，要短）。
export function exportDisabledReason(sourceFormat: string): string | null {
  const format = String(sourceFormat ?? "").toLowerCase();
  if (format === "gif") return "动图只会剩一帧";
  if (format === "svg") return "矢量图不转位图";
  return null;
}

// 运行时探一下 canvas 能不能编 WebP（macOS 的 WebView 可能不行）。
export function canEncodeWebP(): boolean {
  try {
    if (typeof document === "undefined") return false;
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    return canvas.toDataURL("image/webp").startsWith("data:image/webp");
  } catch {
    return false;
  }
}

export function loadExportSettings(): ExportSettings {
  try {
    const raw = localStorage.getItem(EXPORT_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_EXPORT_SETTINGS };
    return normalizeExportSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_EXPORT_SETTINGS };
  }
}

export function persistExportSettings(settings: ExportSettings): void {
  try {
    localStorage.setItem(EXPORT_SETTINGS_KEY, JSON.stringify(normalizeExportSettings(settings)));
  } catch {
    // 无痕窗口 / 禁了站点数据时记不住，不影响这次导出。
  }
}
