import type { HistoryItem } from "../types/domain";

export function cleanBaseURL(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export function sanitizeHistoryForExport(item: HistoryItem): HistoryItem {
  return {
    ...item,
    savedPath: undefined,
    rawPath: undefined,
    fullUrl: undefined,
    imageB64: undefined,
    imageBlob: null,
    previewBlob: null,
    previewOnly: true,
  };
}

export function sanitizeImportedHistoryItem(item: HistoryItem): HistoryItem {
  return sanitizeHistoryForExport(item);
}

export function suggestedImportNameForHistory(item: Pick<HistoryItem, "id" | "mode">): string {
  return `history-${item.mode}-${item.id.slice(0, 8)}.png`;
}

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost"
    || host.endsWith(".localhost")
    || host === "127.0.0.1"
    || host === "::1"
    || host === "0:0:0:0:0:0:0:1";
}

export function needsInsecureOptIn(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "http:" && !isLoopbackHost(hostname);
  } catch {
    return false;
  }
}
