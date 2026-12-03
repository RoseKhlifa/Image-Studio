import type { AppUpdateInfo } from "../types/domain";

export function semverCore(value: string): string {
  const trimmed = value.trim().replace(/^v/i, "");
  const match = /^(\d+\.\d+\.\d+)/.exec(trimmed);
  return match?.[1] ?? "";
}

export function hasRealAppUpdate(currentVersion: string, latestVersion: string, hasUpdateFlag: boolean): boolean {
  if (!hasUpdateFlag) return false;
  const currentCore = semverCore(currentVersion);
  const latestCore = semverCore(latestVersion);
  if (currentCore && latestCore && currentCore === latestCore) {
    return false;
  }
  return true;
}

export function normalizeAppUpdateInfo(raw: unknown): AppUpdateInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const fields = raw as Record<string, unknown>;
  const currentVersion = trimmedString(fields.currentVersion);
  const latestVersion = trimmedString(fields.latestVersion);
  const releaseTag = trimmedString(fields.releaseTag);
  const releaseURL = trimmedString(fields.releaseURL);
  if (!currentVersion || !latestVersion || !releaseTag || !releaseURL) return null;
  const hasUpdate = hasRealAppUpdate(currentVersion, latestVersion, fields.hasUpdate === true);
  const source = trimmedString(fields.source);
  return {
    currentVersion,
    latestVersion,
    releaseTag,
    releaseURL,
    hasUpdate,
    releaseName: trimmedString(fields.releaseName),
    publishedAt: trimmedString(fields.publishedAt),
    body: trimmedString(fields.body),
    source: source === "manifest" || source === "github" ? source : "",
    installKind: trimmedString(fields.installKind),
    canInstall: hasUpdate && fields.canInstall === true,
    manualReason: trimmedString(fields.manualReason),
    required: hasUpdate && fields.required === true,
    downloadSize: nonNegativeInteger(fields.downloadSize),
  };
}

function trimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nonNegativeInteger(value: unknown): number {
  const number = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}
