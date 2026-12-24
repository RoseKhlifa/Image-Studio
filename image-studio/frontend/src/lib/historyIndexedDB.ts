// History kept in the webview's IndexedDB. Hosts with a native library store
// history there instead (see storage.ts); this store then only serves the
// browser preview and the one-time import of what older versions saved.

import type { HistoryItem } from "../types/domain.ts";
import { base64ToBlob, blobToBase64 } from "./images.ts";

const DB_NAME = "image-studio";
const DB_VERSION = 3;
const HISTORY_STORE = "history";
const HISTORY_FULL_STORE = "historyFull";
const LEGACY_DB_NAME = "keyval-store";
const LEGACY_STORE_NAME = "keyval";

// IndexedDB 不能直接索引布尔值，所以加过星的记录另存一个数字字段。没加星的记录
// 不写这个字段，索引里就只有加过星的那几条，「只看星标」不用整表扫一遍。
const STARRED_FLAG = 1;

type HistoryRecord = HistoryItem & {
  searchText: string;
  searchTokens: string[];
  starredFlag?: number;
};
type FullRecord = { id: string; image: Blob };
export type HistoryPageCursor = {
  createdAt: number;
  id: string;
};
export type HistoryPageResult = {
  items: HistoryItem[];
  nextCursor: HistoryPageCursor | null;
};

let dbPromise: Promise<IDBDatabase> | null = null;
let legacyMigrationPromise: Promise<void> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(HISTORY_STORE)) {
          const store = db.createObjectStore(HISTORY_STORE, { keyPath: "id" });
          store.createIndex("createdAt", "createdAt", { unique: false });
          store.createIndex("mode", "mode", { unique: false });
          store.createIndex("createdAt_mode", ["mode", "createdAt"], { unique: false });
          store.createIndex("searchText", "searchText", { unique: false });
          store.createIndex("searchTokens", "searchTokens", { unique: false, multiEntry: true });
        }
        if (!db.objectStoreNames.contains(HISTORY_FULL_STORE)) {
          db.createObjectStore(HISTORY_FULL_STORE, { keyPath: "id" });
        }
        // v3 加的两个索引：已有的库也要补上（升级事务里拿得到旧的 store）。
        const upgrade = req.transaction;
        if (upgrade && db.objectStoreNames.contains(HISTORY_STORE)) {
          const store = upgrade.objectStore(HISTORY_STORE);
          if (!store.indexNames.contains("starredFlag_createdAt")) {
            // 加过星的才有 starredFlag，所以这个索引里只有它们，而且按时间排好了。
            store.createIndex("starredFlag_createdAt", ["starredFlag", "createdAt"], { unique: false });
          }
          if (!store.indexNames.contains("savedPath")) {
            store.createIndex("savedPath", "savedPath", { unique: false });
          }
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
          legacyMigrationPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
  }
  return dbPromise;
}

function openLegacyDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(LEGACY_DB_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

function reqAsPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function cursorAsPromise<T>(
  req: IDBRequest<IDBCursorWithValue | null>,
  opts: {
    limit?: number;
    accept: (value: T) => boolean;
  },
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const out: T[] = [];
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(out);
        return;
      }
      const value = cursor.value as T;
      if (opts.accept(value)) {
        out.push(value);
        if (opts.limit && out.length >= opts.limit) {
          resolve(out);
          return;
        }
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

function normalizeHistoryRecord(item: HistoryItem): HistoryRecord {
  const searchText = `${item.prompt ?? ""} ${item.revisedPrompt ?? ""}`.trim().toLowerCase();
  const record: HistoryRecord = {
    ...item,
    searchText,
    searchTokens: buildSearchTokens(searchText),
  };
  // 取消星标时要把字段删掉，不能留个 0：留着它就还在索引里。
  if (item.starred) record.starredFlag = STARRED_FLAG;
  else delete record.starredFlag;
  return record;
}

function buildSearchTokens(searchText: string): string[] {
  const out = new Set<string>();
  const words = searchText.split(/\s+/).map((w) => w.trim()).filter(Boolean);
  for (const word of words) {
    const max = Math.min(word.length, 24);
    for (let i = 1; i <= max; i++) {
      out.add(word.slice(0, i));
    }
  }
  return Array.from(out);
}

function openHistoryTx(mode: IDBTransactionMode): Promise<{ store: IDBObjectStore; tx: IDBTransaction }> {
  return openDB().then((db) => {
    const tx = db.transaction(HISTORY_STORE, mode);
    return { store: tx.objectStore(HISTORY_STORE), tx };
  });
}

function openFullTx(mode: IDBTransactionMode): Promise<{ store: IDBObjectStore; tx: IDBTransaction }> {
  return openDB().then((db) => {
    const tx = db.transaction(HISTORY_FULL_STORE, mode);
    return { store: tx.objectStore(HISTORY_FULL_STORE), tx };
  });
}

function stripHistoryRecord(record: HistoryRecord): HistoryItem {
  const { searchText, searchTokens, starredFlag, ...item } = record;
  void searchText;
  void searchTokens;
  void starredFlag;
  if (item.savedPath && !item.savedPath.startsWith("memory://") && !item.imageB64) {
    return {
      ...item,
      imageId: undefined,
      previewUrl: undefined,
      fullUrl: undefined,
    };
  }
  return item;
}

export async function persistHistoryItems(items: HistoryItem[]): Promise<void> {
  if (items.length === 0) return;
  const { store, tx } = await openHistoryTx("readwrite");
  for (const item of items) {
    store.put(normalizeHistoryRecord(item));
  }
  await txDone(tx);
}

export async function persistHistoryItem(item: HistoryItem): Promise<void> {
  await persistHistoryItems([item]);
}

export async function persistHistoryFullImages(items: Array<{ id: string; imageB64: string }>): Promise<void> {
  if (items.length === 0) return;
  const { store, tx } = await openFullTx("readwrite");
  for (const item of items) {
    if (!item.id || !item.imageB64.trim()) continue;
    store.put({ id: item.id, image: base64ToBlob(item.imageB64) });
  }
  await txDone(tx);
}

export async function persistHistoryFullImage(id: string, imageB64: string): Promise<void> {
  await persistHistoryFullImages([{ id, imageB64 }]);
}

export async function loadHistoryFullImage(id: string): Promise<string> {
  const { store, tx } = await openFullTx("readonly");
  const rec = await reqAsPromise<FullRecord | undefined>(store.get(id));
  await txDone(tx);
  if (rec?.image) return blobToBase64(rec.image);
  // Results kept in memory (memory:// paths) store the original on the
  // history record itself; the in-memory copy may have dropped it to save
  // space, so read it back from the record.
  const history = await openHistoryTx("readonly");
  const item = await reqAsPromise<HistoryRecord | undefined>(history.store.get(id));
  await txDone(history.tx);
  return item && !item.previewOnly && typeof item.imageB64 === "string" ? item.imageB64 : "";
}

export async function removeHistoryOlderThan(cutoff: number): Promise<string[]> {
  await migrateLegacyHistoryIfNeeded();
  const db = await openDB();
  const tx = db.transaction([HISTORY_STORE, HISTORY_FULL_STORE], "readwrite");
  const donePromise = txDone(tx);
  const historyStore = tx.objectStore(HISTORY_STORE);
  const fullStore = tx.objectStore(HISTORY_FULL_STORE);
  const ids = await new Promise<string[]>((resolve, reject) => {
    const removed: string[] = [];
    const req = historyStore.index("createdAt").openCursor(IDBKeyRange.upperBound(cutoff, true));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) { resolve(removed); return; }
      const id = (cursor.value as HistoryRecord).id;
      removed.push(id);
      cursor.delete();
      fullStore.delete(id);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
  await donePromise;
  await removeLegacyHistoryItems(ids);
  return ids;
}

export async function removeHistoryItem(id: string): Promise<void> {
  await removeLegacyHistoryItems([id]);
  const { store: historyStore, tx: historyTx } = await openHistoryTx("readwrite");
  historyStore.delete(id);
  await txDone(historyTx);

  const { store: fullStore, tx: fullTx } = await openFullTx("readwrite");
  fullStore.delete(id);
  await txDone(fullTx);
}

async function removeLegacyHistoryItems(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const legacy = await openLegacyDB();
  try {
    if (!legacy.objectStoreNames.contains(LEGACY_STORE_NAME)) return;
    const tx = legacy.transaction(LEGACY_STORE_NAME, "readwrite");
    const donePromise = txDone(tx);
    const store = tx.objectStore(LEGACY_STORE_NAME);
    for (const id of ids) {
      store.delete(`history:${id}`);
      store.delete(`history-full:${id}`);
    }
    await donePromise;
  } finally {
    legacy.close();
  }
}

async function clearLegacyHistoryStorage(): Promise<string[]> {
  const legacy = await openLegacyDB();
  if (!legacy.objectStoreNames.contains(LEGACY_STORE_NAME)) return [];

  const tx = legacy.transaction(LEGACY_STORE_NAME, "readwrite");
  const store = tx.objectStore(LEGACY_STORE_NAME);
  const keysRequest = store.getAllKeys();
  const keysPromise = reqAsPromise<IDBValidKey[]>(keysRequest);
  const donePromise = txDone(tx);
  const keys = await keysPromise;
  const historyIDs = new Set<string>();
  for (const key of keys) {
    if (typeof key !== "string") continue;
    if (key.startsWith("history-full:")) {
      historyIDs.add(key.slice("history-full:".length));
      store.delete(key);
      continue;
    }
    if (key.startsWith("history:")) {
      historyIDs.add(key.slice("history:".length));
      store.delete(key);
    }
  }
  await donePromise;
  return Array.from(historyIDs).filter(Boolean);
}

export async function clearHistoryStorage(): Promise<string[]> {
  // Clear the legacy records first so a later migration cannot restore history
  // that the user explicitly deleted. Other legacy keyval data is preserved.
  const legacyIDs = await clearLegacyHistoryStorage();

  const db = await openDB();
  const tx = db.transaction([HISTORY_STORE, HISTORY_FULL_STORE], "readwrite");
  const historyStore = tx.objectStore(HISTORY_STORE);
  const fullStore = tx.objectStore(HISTORY_FULL_STORE);
  const historyKeysPromise = reqAsPromise<IDBValidKey[]>(historyStore.getAllKeys());
  const fullKeysPromise = reqAsPromise<IDBValidKey[]>(fullStore.getAllKeys());
  const donePromise = txDone(tx);
  historyStore.clear();
  fullStore.clear();
  const [historyKeys, fullKeys] = await Promise.all([historyKeysPromise, fullKeysPromise]);
  await donePromise;

  return Array.from(new Set([
    ...legacyIDs,
    ...historyKeys.filter((key): key is string => typeof key === "string"),
    ...fullKeys.filter((key): key is string => typeof key === "string"),
  ]));
}

async function migrateLegacyHistoryIfNeeded(): Promise<void> {
  if (!legacyMigrationPromise) {
    legacyMigrationPromise = migrateLegacyHistory().catch(() => {
      // Keep startup usable after a transient failure, but retry on the next
      // read instead of marking a failed migration permanently complete.
      legacyMigrationPromise = null;
    });
  }
  await legacyMigrationPromise;
}

async function migrateLegacyHistory(): Promise<void> {
  const [historyCount, fullCount] = await Promise.all([withHistoryCount(), withFullCount()]);
  if (historyCount > 0 && fullCount > 0) return;

  const legacy = await openLegacyDB();
  try {
    if (!legacy.objectStoreNames.contains(LEGACY_STORE_NAME)) return;
    const tx = legacy.transaction(LEGACY_STORE_NAME, "readonly");
    const done = txDone(tx);
    const store = tx.objectStore(LEGACY_STORE_NAME);
    if (!store.getAll || !store.getAllKeys) return;
    const [keys, values] = await Promise.all([
      reqAsPromise<IDBValidKey[]>(store.getAllKeys()),
      reqAsPromise<HistoryRecord[]>(store.getAll()),
      done,
    ]);
    const records = keys.map((k, i) => ({ key: k, value: values[i] }));
    const historyItems = records.filter(({ key }) => typeof key === "string" && key.startsWith("history:"));
    const fullItems = records.filter(({ key }) => typeof key === "string" && key.startsWith("history-full:"));

    if (historyCount === 0 && historyItems.length > 0) {
      const { store: histStore, tx: histTx } = await openHistoryTx("readwrite");
      for (const { value } of historyItems) {
        if (!value?.id) continue;
        histStore.put(normalizeHistoryRecord(value));
      }
      await txDone(histTx);
    }

    if (fullCount === 0 && fullItems.length > 0) {
      const { store: fullStore, tx: fullTx } = await openFullTx("readwrite");
      for (const { key, value } of fullItems) {
        if (typeof key !== "string") continue;
        const id = key.slice("history-full:".length);
        if (!id || typeof value !== "string") continue;
        fullStore.put({ id, image: base64ToBlob(value) });
      }
      await txDone(fullTx);
    }
  } finally {
    legacy.close();
  }
}

async function withHistoryCount(): Promise<number> {
  const { store, tx } = await openHistoryTx("readonly");
  const count = await reqAsPromise<number>(store.count());
  await txDone(tx);
  return count;
}

async function withFullCount(): Promise<number> {
  const { store, tx } = await openFullTx("readonly");
  const count = await reqAsPromise<number>(store.count());
  await txDone(tx);
  return count;
}

export async function loadAllHistory(limit?: number): Promise<HistoryItem[]> {
  await migrateLegacyHistoryIfNeeded();
  const { store, tx } = await openHistoryTx("readonly");
  const cappedLimit = typeof limit === "number" && Number.isFinite(limit) && limit > 0
    ? Math.floor(limit)
    : undefined;
  const items = await cursorAsPromise<HistoryRecord>(
    store.index("createdAt").openCursor(null, "prev"),
    {
      limit: cappedLimit,
      accept: () => true,
    },
  );
  await txDone(tx);
  return items.map(stripHistoryRecord);
}

export async function loadHistoryPage(opts?: {
  cursor?: HistoryPageCursor | null;
  limit?: number;
}): Promise<HistoryPageResult> {
  await migrateLegacyHistoryIfNeeded();
  const { store, tx } = await openHistoryTx("readonly");
  const limit = typeof opts?.limit === "number" && Number.isFinite(opts.limit) && opts.limit > 0
    ? Math.floor(opts.limit)
    : 24;
  const boundary = opts?.cursor;
  const range = boundary ? IDBKeyRange.upperBound(boundary.createdAt) : null;
  const result = await new Promise<{ records: HistoryRecord[]; nextCursor: HistoryPageCursor | null }>((resolve, reject) => {
    const out: HistoryRecord[] = [];
    const req = store.index("createdAt").openCursor(range, "prev");
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve({ records: out, nextCursor: null });
        return;
      }
      const value = cursor.value as HistoryRecord;
      if (boundary && value.createdAt === boundary.createdAt) {
        const order = indexedDB.cmp(cursor.primaryKey, boundary.id);
        if (order >= 0) {
          // Seek over timestamp ties instead of materializing each earlier
          // result. Keep a correct fallback for older embedded webviews.
          if (order > 0 && typeof cursor.continuePrimaryKey === "function") {
            cursor.continuePrimaryKey(boundary.createdAt, boundary.id);
          } else {
            cursor.continue();
          }
          return;
        }
      }
      if (out.length >= limit) {
        resolve({
          records: out,
          nextCursor: { createdAt: out[out.length - 1].createdAt, id: out[out.length - 1].id },
        });
        return;
      }
      out.push(value);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
  await txDone(tx);
  return {
    items: result.records.map(stripHistoryRecord),
    nextCursor: result.nextCursor,
  };
}

// 只看星标：只走加过星的那个索引，所以界面上还没翻到的旧记录也找得到。
// 新的在前；limit 为正时只取最新的那些。
export async function loadStarredHistory(limit?: number): Promise<HistoryItem[]> {
  await migrateLegacyHistoryIfNeeded();
  const { store, tx } = await openHistoryTx("readonly");
  const capped = typeof limit === "number" && Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : undefined;
  const range = IDBKeyRange.bound([STARRED_FLAG, -Infinity], [STARRED_FLAG, Infinity]);
  const items = await cursorAsPromise<HistoryRecord>(
    store.index("starredFlag_createdAt").openCursor(range, "prev"),
    { limit: capped, accept: () => true },
  );
  await txDone(tx);
  return items.map(stripHistoryRecord);
}

// 按出图文件找记录，修改链顺着源图往上找时用。
export async function loadHistoryBySavedPath(savedPath: string): Promise<HistoryItem | null> {
  const needle = savedPath?.trim();
  if (!needle) return null;
  await migrateLegacyHistoryIfNeeded();
  const { store, tx } = await openHistoryTx("readonly");
  const found = await reqAsPromise<HistoryRecord | undefined>(store.index("savedPath").get(needle));
  await txDone(tx);
  return found ? stripHistoryRecord(found) : null;
}

export async function loadHistoryByFilters(opts: {
  mode?: "all" | "generate" | "edit";
  from?: number;
  q?: string;
  limit?: number;
}): Promise<HistoryItem[]> {
  await migrateLegacyHistoryIfNeeded();
  const { store, tx } = await openHistoryTx("readonly");
  const needle = opts.q?.trim().toLowerCase() ?? "";
  const from = opts.from ?? 0;
  const terms = needle ? needle.split(/\s+/).filter(Boolean) : [];
  const accept = (item: HistoryRecord): boolean => {
    if (opts.mode && opts.mode !== "all" && item.mode !== opts.mode) return false;
    if (from > 0 && item.createdAt < from) return false;
    if (needle && !item.searchText.includes(needle)) return false;
    return true;
  };

  let items: HistoryRecord[] = [];
  if (needle && terms.length > 0) {
    const candidateIDs = await collectCandidateIDs(store, terms);
    const records = await Promise.all(candidateIDs.map((id) => reqAsPromise<HistoryRecord | undefined>(store.get(id))));
    items = records.filter((v): v is HistoryRecord => !!v && accept(v));
  } else if (opts.mode && opts.mode !== "all") {
    const range = from > 0
      ? IDBKeyRange.bound([opts.mode, from], [opts.mode, Number.MAX_SAFE_INTEGER])
      : IDBKeyRange.bound([opts.mode, 0], [opts.mode, Number.MAX_SAFE_INTEGER]);
    items = await cursorAsPromise<HistoryRecord>(store.index("createdAt_mode").openCursor(range, "prev"), {
      limit: opts.limit,
      accept,
    });
  } else if (from > 0) {
    items = await cursorAsPromise<HistoryRecord>(store.index("createdAt").openCursor(IDBKeyRange.lowerBound(from), "prev"), {
      limit: opts.limit,
      accept,
    });
  } else {
    items = await cursorAsPromise<HistoryRecord>(store.openCursor(null, "prev"), {
      limit: opts.limit,
      accept,
    });
  }

  await txDone(tx);
  return items.map(stripHistoryRecord);
}

async function collectCandidateIDs(store: IDBObjectStore, terms: string[]): Promise<string[]> {
  if (terms.length === 0) return [];
  const byTerm = await Promise.all(
    terms.map((term) => reqAsPromise<HistoryRecord[]>(store.index("searchTokens").getAll(term))),
  );
  const sets = byTerm.map((items) => new Set(items.map((item) => item.id)));
  if (sets.length === 0) return [];
  const [first, ...rest] = sets;
  const out: string[] = [];
  for (const id of first) {
    if (rest.every((set) => set.has(id))) out.push(id);
  }
  return out;
}
