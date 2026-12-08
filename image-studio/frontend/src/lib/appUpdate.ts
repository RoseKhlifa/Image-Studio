import type { AppUpdateInfo, AppUpdateOutcome, AppUpdatePhase, AppUpdateStatus } from "../types/domain";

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

// 比较两个版本号，只看 x.y.z：a 更新返回 1，更旧返回 -1，一样或认不出来返回 0。
export function compareAppVersions(a: string, b: string): number {
  const left = semverCore(a).split(".").map(Number);
  const right = semverCore(b).split(".").map(Number);
  if (left.length !== 3 || right.length !== 3) return 0;
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1;
  }
  return 0;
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

const APP_UPDATE_PHASES: readonly AppUpdatePhase[] = ["idle", "downloading", "ready", "installing", "error"];

export const IDLE_APP_UPDATE_STATUS: AppUpdateStatus = {
  phase: "idle",
  version: "",
  received: 0,
  total: 0,
  error: "",
  detail: "",
};

export function normalizeAppUpdateStatus(raw: unknown): AppUpdateStatus {
  if (!raw || typeof raw !== "object") return { ...IDLE_APP_UPDATE_STATUS };
  const fields = raw as Record<string, unknown>;
  const phase = APP_UPDATE_PHASES.find((value) => value === fields.phase) ?? "idle";
  return {
    phase,
    version: trimmedString(fields.version),
    received: nonNegativeInteger(fields.received),
    total: nonNegativeInteger(fields.total),
    error: trimmedString(fields.error),
    detail: trimmedString(fields.detail),
  };
}

// 下载或安装进行中，此时不能再发起新的下载。
export function isAppUpdateBusy(status: AppUpdateStatus): boolean {
  return status.phase === "downloading" || status.phase === "installing";
}

// 下载进度百分比（0–100）；总大小未知时返回 null。
export function appUpdateProgressPercent(status: AppUpdateStatus): number | null {
  if (status.total <= 0) return null;
  return Math.min(100, Math.max(0, Math.floor((status.received / status.total) * 100)));
}

export function formatUpdateSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[unit]}`;
}

// 发布时间按本地日期显示，例如 2026-12-01；无法识别时返回空串。
export function formatReleaseDate(value: string | undefined): string {
  const time = Date.parse(value?.trim() ?? "");
  if (!Number.isFinite(time)) return "";
  const date = new Date(time);
  const pad = (number: number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function normalizeAppUpdateOutcome(raw: unknown): AppUpdateOutcome {
  const fields = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const result = fields.result === "updated" || fields.result === "failed" ? fields.result : "";
  const toVersion = trimmedString(fields.toVersion);
  return {
    // 没有目标版本就无从说起。
    result: toVersion ? result : "",
    fromVersion: trimmedString(fields.fromVersion),
    toVersion,
    currentVersion: trimmedString(fields.currentVersion),
    renamedTo: trimmedString(fields.renamedTo),
  };
}

// 启动后提示上次应用内更新的结果；没有结果时返回 null。
export function appUpdateOutcomeToast(outcome: AppUpdateOutcome): { text: string; kind: "success" | "warn" } | null {
  if (outcome.result === "updated") {
    // Windows 便携版更新后改成了新版本的文件名，告诉用户新程序在哪。
    const renamed = outcome.renamedTo
      ? `。程序文件已改名为 ${outcome.renamedTo}，还在原来的文件夹里；固定到任务栏或桌面的旧快捷方式需要重新创建`
      : "";
    return { text: `已更新到 v${outcome.toVersion}${renamed}`, kind: "success" };
  }
  if (outcome.result === "failed") {
    const current = outcome.currentVersion ? `，当前仍是 v${outcome.currentVersion}` : "";
    return { text: `更新到 v${outcome.toVersion} 没有完成${current}。可以在设置中重新检查更新。`, kind: "warn" };
  }
  return null;
}

function trimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nonNegativeInteger(value: unknown): number {
  const number = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}
