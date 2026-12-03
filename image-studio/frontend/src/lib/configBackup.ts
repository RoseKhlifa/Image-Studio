import { targetPlatform } from "../platform/index.ts";
import {
  applyConfigSnapshot,
  buildConfigSnapshot,
  type CompatibilityExportInput,
  type ConfigSnapshot,
} from "./compatState.ts";

// 配置备份文件：Android 自动写到 Documents/ImageStudio，卸载重装后从这里恢复。
export const CONFIG_BACKUP_KIND = "image-studio-config-backup";
export const CONFIG_BACKUP_VERSION = 1;

export type ConfigBackupFile = {
  kind: typeof CONFIG_BACKUP_KIND;
  version: number;
  // ISO 时间。
  createdAt: string;
  appVersion: string;
  platform: string;
  config: ConfigSnapshot;
};

export function createConfigBackup(input: CompatibilityExportInput, appVersion: string, now = new Date()): ConfigBackupFile {
  return {
    kind: CONFIG_BACKUP_KIND,
    version: CONFIG_BACKUP_VERSION,
    createdAt: now.toISOString(),
    appVersion,
    platform: targetPlatform,
    config: buildConfigSnapshot(input),
  };
}

export function serializeConfigBackup(backup: ConfigBackupFile): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

// 无法恢复时抛出可以直接展示给用户的错误。
export function parseConfigBackup(text: string): ConfigBackupFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("文件不是有效的 JSON，无法恢复配置");
  }
  const source = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
  if (!source || source.kind !== CONFIG_BACKUP_KIND) {
    throw new Error("这不是 Image Studio 的配置备份文件");
  }
  const version = source.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    throw new Error("配置备份的格式无法识别");
  }
  if (version > CONFIG_BACKUP_VERSION) {
    throw new Error("这个配置备份来自更新的版本，请先更新 Image Studio");
  }
  if (!source.config || typeof source.config !== "object") {
    throw new Error("配置备份缺少配置内容");
  }
  return {
    kind: CONFIG_BACKUP_KIND,
    version,
    createdAt: typeof source.createdAt === "string" ? source.createdAt : "",
    appVersion: typeof source.appVersion === "string" ? source.appVersion : "",
    platform: typeof source.platform === "string" ? source.platform : "",
    config: source.config as ConfigSnapshot,
  };
}

// 写入本机存储，返回恢复后的配置；页面需要重新加载才会用上。
export function applyConfigBackup(backup: ConfigBackupFile): ConfigSnapshot {
  const applied = applyConfigSnapshot(backup.config);
  if (!applied) throw new Error("配置备份缺少配置内容");
  return applied;
}

// “2026-12-03 18:20”，用本地时间；无法识别时返回空串。
export function formatConfigBackupTime(value: string | number): string {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// 设置里显示的配置备份状态。
export type ConfigBackupState = {
  // 宿主能写配置备份（目前只有 Android）。
  available: boolean;
  // 现在能写：Android 9 要先选择备份保存的位置。
  supported: boolean;
  // 备份所在位置，例如 Documents/ImageStudio/image-studio-config.json。
  location: string;
  // 上次写入的时间（毫秒），没写过为 0。
  lastWrittenAt: number;
  busy: "" | "backup" | "restore";
  // 上次自动备份失败的原因，成功后清空。
  error: string;
};

export const INITIAL_CONFIG_BACKUP_STATE: ConfigBackupState = {
  available: false,
  supported: false,
  location: "",
  lastWrittenAt: 0,
  busy: "",
  error: "",
};

export function normalizeConfigBackupInfo(raw: unknown): Pick<ConfigBackupState, "supported" | "location" | "lastWrittenAt"> {
  const source = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const lastWrittenAt = typeof source.lastWrittenAt === "number" && Number.isFinite(source.lastWrittenAt) ? source.lastWrittenAt : 0;
  return {
    supported: source.supported === true,
    location: typeof source.location === "string" ? source.location : "",
    lastWrittenAt: Math.max(0, lastWrittenAt),
  };
}

const AUTO_BACKUP_KEY = "gptcodex.autoBackupConfig";
const RESTORED_KEY = "gptcodex.configBackupRestored";

// 默认开启；只记录关闭。
export function readAutoBackupConfig(): boolean {
  try {
    return localStorage.getItem(AUTO_BACKUP_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeAutoBackupConfig(enabled: boolean): void {
  try {
    if (enabled) localStorage.removeItem(AUTO_BACKUP_KEY);
    else localStorage.setItem(AUTO_BACKUP_KEY, "0");
  } catch {
    // 存储不可用时只在本次运行中生效。
  }
}

// 恢复后页面会重新加载，用这个标记在重新加载后提示一次。
export function markConfigBackupRestored(): void {
  try {
    localStorage.setItem(RESTORED_KEY, "1");
  } catch {
    // 只是少一次提示。
  }
}

export function takeConfigBackupRestored(): boolean {
  try {
    const restored = localStorage.getItem(RESTORED_KEY) === "1";
    if (restored) localStorage.removeItem(RESTORED_KEY);
    return restored;
  } catch {
    return false;
  }
}

// 确认框和提示里用的摘要：“2026-12-03 18:20 · 2 个上游配置”。
export function describeConfigBackup(backup: ConfigBackupFile): string {
  const count = Array.isArray(backup.config?.profiles) ? backup.config.profiles.length : 0;
  const time = formatConfigBackupTime(backup.createdAt);
  return [time, `${count} 个上游配置`].filter(Boolean).join(" · ");
}
