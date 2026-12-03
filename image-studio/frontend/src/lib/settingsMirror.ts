// 设置同时存进宿主的本地数据库。WebView 的 localStorage 被清掉以后（重装 WebView2、
// 清理浏览数据、磁盘紧张时被内核回收），启动时先从数据库恢复，再加载应用。
//
// 只同步本应用自己的键（gptcodex.*、android-shell.*），不含 API Key：桌面端的 Key 在系统
// 凭据管理器里，旧版留在 localStorage 里的 Key 也不往数据库里抄。

import { canUseHostLibrary, LibrarySettings, LibrarySettingsUpdate } from "../platform/runtime/host.ts";

// localStorage 里有这个键，说明它和数据库同步过；没有就是新的（或被清空过）。
export const SETTINGS_SYNCED_KEY = "gptcodex.librarySettingsSynced";
// 记录这个 WebView 读过哪一版兼容状态文件，跟着 WebView 走，不同步。
const COMPAT_MARKER_KEY = "gptcodex.compatStateUpdatedAt";
const RESTORE_TIMEOUT_MS = 4_000;
const FLUSH_DELAY_MS = 300;
const RETRY_DELAY_MS = 5_000;

export function isMirroredSettingKey(key: string): boolean {
  if (!key.startsWith("gptcodex.") && !key.startsWith("android-shell.")) return false;
  if (/apikey/i.test(key)) return false;
  return key !== SETTINGS_SYNCED_KEY && key !== COMPAT_MARKER_KEY;
}

export type SettingsSyncPlan = {
  // 写进 localStorage 的值（从数据库恢复）。
  restore: Record<string, string>;
  // 写进数据库的值和要从数据库删除的键。
  set: Record<string, string>;
  remove: string[];
};

// local 是 localStorage 里要同步的键，stored 是数据库里的。
// localStorage 同步过：以它为准，把差异写回数据库（包括没来得及写回的改动）。
// 没同步过：数据库里有的键恢复到 localStorage，只有 localStorage 有的键补进数据库。
export function planSettingsSync(
  local: Record<string, string>,
  stored: Record<string, string>,
  synced: boolean,
): SettingsSyncPlan {
  const plan: SettingsSyncPlan = { restore: {}, set: {}, remove: [] };
  if (synced) {
    for (const [key, value] of Object.entries(local)) {
      if (stored[key] !== value) plan.set[key] = value;
    }
    for (const key of Object.keys(stored)) {
      if (isMirroredSettingKey(key) && !(key in local)) plan.remove.push(key);
    }
    return plan;
  }
  for (const [key, value] of Object.entries(stored)) {
    if (isMirroredSettingKey(key) && local[key] !== value) plan.restore[key] = value;
  }
  for (const [key, value] of Object.entries(local)) {
    if (!(key in stored)) plan.set[key] = value;
  }
  return plan;
}

function readMirroredLocalSettings(storage: Storage): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key === null || !isMirroredSettingKey(key)) continue;
    const value = storage.getItem(key);
    if (value !== null) out[key] = value;
  }
  return out;
}

function browserLocalStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

let started = false;

// 启动应用之前调用：和数据库对一遍设置，然后开始把之后的改动写回数据库。
// 宿主没有数据库或没及时回应时什么都不做，这次只用 localStorage；绝不拿可能被清空过的
// localStorage 去覆盖数据库。
export async function startSettingsMirror(): Promise<void> {
  if (started) return;
  const storage = browserLocalStorage();
  if (!storage || !canUseHostLibrary()) return;
  let stored: Record<string, string>;
  try {
    stored = await withTimeout(LibrarySettings(), RESTORE_TIMEOUT_MS);
  } catch (error) {
    if (typeof console !== "undefined") console.warn("settings library unavailable", error);
    return;
  }
  started = true;
  const synced = storage.getItem(SETTINGS_SYNCED_KEY) !== null;
  const plan = planSettingsSync(readMirroredLocalSettings(storage), stored, synced);
  for (const [key, value] of Object.entries(plan.restore)) {
    try {
      storage.setItem(key, value);
    } catch {
      // 写不进去（空间满）的键这次用默认值；数据库里的值保持不变。
    }
  }
  const mirror = createSettingsMirror(storage, (set, remove) => LibrarySettingsUpdate(set, remove));
  mirror.queue([...Object.keys(plan.set), ...plan.remove]);
  try {
    storage.setItem(SETTINGS_SYNCED_KEY, "1");
  } catch {
    // 下次启动按没同步过处理：数据库里的值会恢复回来，不会丢。
  }
  installStorageHooks(storage, (key) => {
    if (key === null) mirror.queueAllKnown();
    else if (isMirroredSettingKey(key)) mirror.queue([key]);
  });
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", () => mirror.flushNow());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") mirror.flushNow();
    });
  }
}

type SettingsWriter = (set: Record<string, string>, remove: string[]) => Promise<void>;

// 记下改过的键，稍后一起写回数据库；写失败的键过几秒重试。
export function createSettingsMirror(storage: Storage, write: SettingsWriter, delayMs = FLUSH_DELAY_MS) {
  const dirty = new Set<string>();
  const known = new Set<string>(Object.keys(readMirroredLocalSettings(storage)));
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;

  const schedule = (ms: number) => {
    if (timer || dirty.size === 0) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, ms);
  };

  const flush = async (): Promise<void> => {
    if (inFlight) {
      await inFlight;
      if (dirty.size > 0) return flush();
      return;
    }
    if (dirty.size === 0) return;
    const keys = Array.from(dirty);
    dirty.clear();
    const set: Record<string, string> = {};
    const remove: string[] = [];
    for (const key of keys) {
      let value: string | null = null;
      try {
        value = storage.getItem(key);
      } catch {
        value = null;
      }
      if (value === null) {
        remove.push(key);
        known.delete(key);
      } else {
        set[key] = value;
        known.add(key);
      }
    }
    inFlight = write(set, remove).catch((error) => {
      if (typeof console !== "undefined") console.warn("settings mirror write failed", error);
      for (const key of keys) dirty.add(key);
      schedule(RETRY_DELAY_MS);
    }).finally(() => {
      inFlight = null;
    });
    await inFlight;
  };

  return {
    queue(keys: string[]) {
      for (const key of keys) dirty.add(key);
      schedule(delayMs);
    },
    queueAllKnown() {
      for (const key of known) dirty.add(key);
      schedule(delayMs);
    },
    flushNow(): Promise<void> {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      return flush();
    },
  };
}

// 在 Storage 的原型上包一层：localStorage 的键变了就通知 onChange（clear 时传 null）。
// 只能改原型上的方法——给 localStorage.setItem 赋值只会存进一个叫 setItem 的条目。
export function installStorageHooks(target: Storage, onChange: (key: string | null) => void): () => void {
  const proto = Object.getPrototypeOf(target) as Storage;
  const originalSetItem = proto.setItem;
  const originalRemoveItem = proto.removeItem;
  const originalClear = proto.clear;
  proto.setItem = function setItem(this: Storage, key: string, value: string) {
    originalSetItem.call(this, key, value);
    if (this === target) onChange(String(key));
  };
  proto.removeItem = function removeItem(this: Storage, key: string) {
    originalRemoveItem.call(this, key);
    if (this === target) onChange(String(key));
  };
  proto.clear = function clear(this: Storage) {
    originalClear.call(this);
    if (this === target) onChange(null);
  };
  return () => {
    proto.setItem = originalSetItem;
    proto.removeItem = originalRemoveItem;
    proto.clear = originalClear;
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}
