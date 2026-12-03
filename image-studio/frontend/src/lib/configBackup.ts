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
