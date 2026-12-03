// 磁盘空间检查。空间快用完时新图片和历史记录会写不进去，WebView 的存储也可能被内核清掉，
// 所以启动时和出图后查一下，不够了就提醒。
//
// 宿主能报告磁盘空间时（桌面端），查数据目录和输出目录所在的磁盘；否则看浏览器分给这个
// 页面的存储配额还剩多少。

import { StorageStatus } from "../platform/runtime/host.ts";
import type { StorageStatusLike } from "../platform/runtime/hostTypes.ts";

// 出图后最多隔这么久查一次。
const CHECK_INTERVAL_MS = 10 * 60_000;
// 同样的提醒隔这么久才再出现。
const WARN_INTERVAL_MS = 60 * 60_000;
// 只能看配额时，剩下不到这么多就提醒。
export const LOW_QUOTA_BYTES = 256 * 1024 * 1024;

type QuotaEstimate = { usage?: number; quota?: number };

export function formatStorageBytes(bytes: number): string {
  const value = Math.max(0, bytes);
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(value / 1024 ** 2))} MB`;
}

function volumeLabel(path: string): string {
  const drive = /^([A-Za-z]):/.exec(path.trim());
  if (drive) return `${drive[1].toUpperCase()} 盘`;
  return `“${path.trim()}”所在的磁盘`;
}

// 空间不够时返回提醒文字，够用返回 null。
export function storageWarningText(status: StorageStatusLike | null, estimate: QuotaEstimate | null): string | null {
  if (status) {
    const low = (Array.isArray(status.volumes) ? status.volumes : []).filter((volume) => volume?.low);
    if (low.length === 0) return null;
    const parts = low.map((volume) => `${volumeLabel(volume.path)}只剩 ${formatStorageBytes(volume.freeBytes)}`);
    return `磁盘空间不足：${parts.join("，")}。空间用完后新图片和历史记录会保存失败，请先清理磁盘。`;
  }
  const quota = Number(estimate?.quota);
  const usage = Number(estimate?.usage) || 0;
  if (!Number.isFinite(quota) || quota <= 0) return null;
  const left = quota - usage;
  if (left >= LOW_QUOTA_BYTES) return null;
  return `存储空间不足：应用还能用的空间只剩 ${formatStorageBytes(left)}，历史记录可能保存失败，请清理设备空间。`;
}

async function estimateQuota(): Promise<QuotaEstimate | null> {
  try {
    if (typeof navigator === "undefined" || typeof navigator.storage?.estimate !== "function") return null;
    return await navigator.storage.estimate();
  } catch {
    return null;
  }
}

let lastCheckAt = 0;
let lastWarnAt = 0;
let running: Promise<string | null> | null = null;

// 查一次空间，需要提醒时返回提醒文字。force 用在启动和保存失败时：不管上次什么时候查过、
// 提醒过，都重新查、重新提醒。
export function checkStorageSpace(opts: { force?: boolean } = {}): Promise<string | null> {
  const now = Date.now();
  if (!opts.force && now - lastCheckAt < CHECK_INTERVAL_MS) return Promise.resolve(null);
  if (running) return running;
  lastCheckAt = now;
  running = (async () => {
    const status = await StorageStatus().catch(() => null);
    const text = storageWarningText(status, status ? null : await estimateQuota());
    if (!text) return null;
    if (!opts.force && Date.now() - lastWarnAt < WARN_INTERVAL_MS) return null;
    lastWarnAt = Date.now();
    return text;
  })().finally(() => {
    running = null;
  });
  return running;
}

export async function warnIfStorageLow(
  push: (text: string, kind: "warn", ttl: number) => void,
  opts: { force?: boolean } = {},
): Promise<void> {
  const text = await checkStorageSpace(opts).catch(() => null);
  if (text) push(text, "warn", 12_000);
}

// 请浏览器内核别在空间紧张时清掉这个页面的存储。内核自己决定给不给，不会弹窗。
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || typeof navigator.storage?.persist !== "function") return false;
    if (typeof navigator.storage.persisted === "function" && await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
