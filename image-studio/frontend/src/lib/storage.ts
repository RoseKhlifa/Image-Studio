// 历史记录的存储入口。历史目前都存在 WebView 的 IndexedDB 里，见 historyIndexedDB.ts。

export * from "./historyIndexedDB.ts";

const TRUSTED_OUTPUT_ROOTS_KEY = "gptcodex.trustedOutputRoots";
const LEGACY_SHARED_API_KEY = "gptcodex.apiKey";

export function loadLegacySharedAPIKey(): string {
  try {
    return localStorage.getItem(LEGACY_SHARED_API_KEY) ?? "";
  } catch {
    return "";
  }
}

export function loadLegacyModeAPIKey(mode: "responses" | "images"): string {
  try {
    return localStorage.getItem(`gptcodex.${mode}.apiKey`) ?? "";
  } catch {
    return "";
  }
}

export function clearLegacyAPIKeys(): void {
  try {
    localStorage.removeItem(LEGACY_SHARED_API_KEY);
    localStorage.removeItem("gptcodex.responses.apiKey");
    localStorage.removeItem("gptcodex.images.apiKey");
  } catch {
    // ignore
  }
}

export function loadTrustedOutputRoots(): string[] {
  try {
    const raw = localStorage.getItem(TRUSTED_OUTPUT_ROOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string" && !!v.trim())
      : [];
  } catch {
    return [];
  }
}

export function rememberTrustedOutputRoot(root: string): string[] {
  const cleaned = root.trim();
  if (!cleaned) return loadTrustedOutputRoots();
  const next = Array.from(new Set([...loadTrustedOutputRoots(), cleaned]));
  try {
    localStorage.setItem(TRUSTED_OUTPUT_ROOTS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
