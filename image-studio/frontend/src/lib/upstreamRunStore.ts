// 上游请求记录存在哪里：桌面端存进本地数据库（library.db 的 upstream_runs 表），Android 和
// 浏览器预览存进 WebView 的 IndexedDB（image-studio-stats 库）。
//
// 记录只用来做统计：写不进去时只在控制台提醒，不打扰出图。只保留最近 90 天，每次启动后
// 第一次写入时删掉更早的。

import {
  canUseHostRunLibrary,
  LibraryRunsClear,
  LibraryRunsDeleteBefore,
  LibraryRunsPut,
  LibraryRunsSince,
} from "../platform/runtime/host.ts";
import { normalizeUpstreamRun, type UpstreamRun } from "./upstreamRuns.ts";

export const UPSTREAM_RUN_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
// 面板一次最多读这么多条，免得几个月的记录一次性挤过桥。
export const UPSTREAM_RUN_READ_LIMIT = 20_000;

const DB_NAME = "image-studio-stats";
const DB_VERSION = 1;
const RUN_STORE = "upstream_runs";

type RunBackend = {
  put(runs: UpstreamRun[]): Promise<void>;
  since(since: number, limit: number): Promise<unknown[]>;
  deleteBefore(cutoff: number): Promise<number>;
  clear(): Promise<number>;
};

const libraryBackend: RunBackend = {
  put: (runs) => LibraryRunsPut(runs),
  since: (since, limit) => LibraryRunsSince(since, limit),
  deleteBefore: (cutoff) => LibraryRunsDeleteBefore(cutoff),
  clear: () => LibraryRunsClear(),
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB is not available"));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(RUN_STORE)) {
          const store = db.createObjectStore(RUN_STORE, { keyPath: "id" });
          store.createIndex("at", "at", { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

const webBackend: RunBackend = {
  async put(runs) {
    const db = await openDB();
    const tx = db.transaction(RUN_STORE, "readwrite");
    const store = tx.objectStore(RUN_STORE);
    for (const run of runs) store.put(run);
    await transactionDone(tx);
  },
  async since(since, limit) {
    const db = await openDB();
    const tx = db.transaction(RUN_STORE, "readonly");
    const out: unknown[] = [];
    const req = tx.objectStore(RUN_STORE).index("at").openCursor(IDBKeyRange.lowerBound(since), "prev");
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor || out.length >= limit) return;
      out.push(cursor.value);
      cursor.continue();
    };
    await transactionDone(tx);
    return out;
  },
  async deleteBefore(cutoff) {
    const db = await openDB();
    const tx = db.transaction(RUN_STORE, "readwrite");
    let removed = 0;
    const req = tx.objectStore(RUN_STORE).index("at").openCursor(IDBKeyRange.upperBound(cutoff, true));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      cursor.delete();
      removed += 1;
      cursor.continue();
    };
    await transactionDone(tx);
    return removed;
  },
  async clear() {
    const db = await openDB();
    const tx = db.transaction(RUN_STORE, "readwrite");
    const store = tx.objectStore(RUN_STORE);
    const count = store.count();
    store.clear();
    await transactionDone(tx);
    return Number(count.result) || 0;
  },
};

function runBackend(): RunBackend {
  return canUseHostRunLibrary() ? libraryBackend : webBackend;
}

let pruned = false;
const listeners = new Set<() => void>();

// 只给测试用：下次写入时重新清理过期记录。
export function resetUpstreamRunStoreForTests(): void {
  pruned = false;
}

// 有新记录或记录被清空时通知，打开着的统计面板据此刷新。
export function onUpstreamRunsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyChanged(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch (error) {
      warn("upstream runs listener failed", error);
    }
  }
}

export async function recordUpstreamRuns(runs: UpstreamRun[], now = Date.now()): Promise<void> {
  if (runs.length === 0) return;
  const backend = runBackend();
  try {
    await backend.put(runs);
  } catch (error) {
    warn("could not save upstream runs", error);
    return;
  }
  notifyChanged();
  if (!pruned) {
    pruned = true;
    await backend.deleteBefore(now - UPSTREAM_RUN_RETENTION_MS).catch((error) => {
      warn("could not remove old upstream runs", error);
    });
  }
}

// since 之后开始的请求，新的在前。
export async function loadUpstreamRuns(since: number, limit = UPSTREAM_RUN_READ_LIMIT): Promise<UpstreamRun[]> {
  const raw = await runBackend().since(Math.max(0, Math.floor(since)), limit);
  const runs: UpstreamRun[] = [];
  for (const item of raw) {
    const run = normalizeUpstreamRun(item);
    if (run) runs.push(run);
  }
  return runs;
}

export async function clearUpstreamRuns(): Promise<number> {
  const removed = await runBackend().clear();
  notifyChanged();
  return removed;
}

function warn(message: string, error: unknown): void {
  if (typeof console !== "undefined") console.warn(message, error);
}
