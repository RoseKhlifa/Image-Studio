// An in-memory stand-in for the desktop backend's library bindings. Arguments
// go through JSON like they do over the Wails bridge, so Blobs arrive as {}.
// Items that carry their image as base64 without a file get a fake file path,
// the way the backend writes them to the output folder.

function viaBridge(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function newestFirst(a, b) {
  if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

export function createFakeLibrary({ importedAt = 0, compat = null, failStatus = false, putDelay = null } = {}) {
  const docs = new Map();
  const settings = new Map();
  const meta = new Map();
  const puts = [];
  const runs = new Map();
  const runDeletes = [];
  if (importedAt) meta.set("web_imported_at", String(importedAt));

  const sorted = () => Array.from(docs.values()).sort(newestFirst).map(viaBridge);

  const service = {
    async LibraryStatus() {
      if (failStatus) throw new Error("library unavailable");
      return {
        path: "/data/library/library.db",
        historyCount: docs.size,
        settingsCount: settings.size,
        webImportedAt: Number(meta.get("web_imported_at") || 0),
      };
    },
    async LibraryMarkWebImported() {
      meta.set("web_imported_at", String(Date.now()));
    },
    async LibraryHistoryPut(items) {
      if (putDelay) await putDelay();
      for (const raw of viaBridge(items)) {
        puts.push(raw);
        if (typeof raw?.id !== "string" || !raw.id.trim() || !(raw.createdAt > 0)) continue;
        const doc = { ...raw };
        if (doc.imageB64 && (!doc.savedPath || doc.savedPath.startsWith("memory://"))) {
          doc.savedPath = `/data/images/${doc.id}.png`;
          delete doc.imageB64;
        }
        docs.set(doc.id, doc);
      }
    },
    async LibraryHistoryPage(cursor, limit) {
      const all = sorted().filter((doc) => !cursor
        || doc.createdAt < cursor.createdAt
        || (doc.createdAt === cursor.createdAt && doc.id < cursor.id));
      const items = all.slice(0, limit);
      const last = items.at(-1);
      return { items, nextCursor: all.length > limit && last ? { createdAt: last.createdAt, id: last.id } : null };
    },
    async LibraryHistoryAll(limit) {
      const all = sorted();
      return limit > 0 ? all.slice(0, limit) : all;
    },
    async LibraryHistoryMissing(ids) {
      return ids.filter((id) => !docs.has(id));
    },
    async LibraryHistoryDelete(ids) {
      for (const id of ids) docs.delete(id);
    },
    async LibraryHistoryDeleteBefore(cutoff) {
      const removed = [];
      for (const doc of docs.values()) if (doc.createdAt < cutoff) removed.push(doc.id);
      for (const id of removed) docs.delete(id);
      return removed;
    },
    async LibraryHistoryClear() {
      const ids = Array.from(docs.keys());
      docs.clear();
      return ids;
    },
    async LibrarySettings() {
      return Object.fromEntries(settings);
    },
    async LibrarySettingsUpdate(set, remove) {
      for (const [key, value] of Object.entries(set ?? {})) settings.set(key, value);
      for (const key of remove ?? []) settings.delete(key);
    },
    async LibraryRunsPut(items) {
      for (const raw of viaBridge(items)) {
        if (typeof raw?.id !== "string" || !raw.id.trim() || !(raw.at > 0)) continue;
        runs.set(raw.id, raw);
      }
    },
    async LibraryRunsSince(since, limit) {
      const all = Array.from(runs.values())
        .filter((run) => run.at >= since)
        .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
        .map(viaBridge);
      return limit > 0 ? all.slice(0, limit) : all;
    },
    async LibraryRunsDeleteBefore(cutoff) {
      runDeletes.push(cutoff);
      let removed = 0;
      for (const run of Array.from(runs.values())) {
        if (run.at < cutoff) {
          runs.delete(run.id);
          removed += 1;
        }
      }
      return removed;
    },
    async LibraryRunsClear() {
      const removed = runs.size;
      runs.clear();
      return removed;
    },
    async LoadCompatibilityState() {
      return viaBridge(compat);
    },
    async SaveCompatibilityState() {},
  };

  return { service, docs, settings, meta, puts, runs, runDeletes };
}

// A minimal Web Storage whose methods live on the prototype, like the real one.
export class FakeStorage {
  #items = new Map();
  get length() { return this.#items.size; }
  key(index) { return Array.from(this.#items.keys())[index] ?? null; }
  getItem(key) { return this.#items.has(String(key)) ? this.#items.get(String(key)) : null; }
  setItem(key, value) { this.#items.set(String(key), String(value)); }
  removeItem(key) { this.#items.delete(String(key)); }
  clear() { this.#items.clear(); }
  entries() { return Object.fromEntries(this.#items); }
}
