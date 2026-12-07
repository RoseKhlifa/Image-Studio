// 历史记录存在哪里，由这里决定。
//
// 宿主提供本地数据库时（桌面端的 Go 后端，以及支持它的 Android 壳），历史存进数据库；
// 浏览器预览和旧版 Android 壳继续用 WebView 的 IndexedDB。WebView 的存储归浏览器内核管，
// 磁盘紧张时可能被整个清掉；数据库文件只有用户自己删除才会消失。
//
// 第一次用上数据库时，旧版存在 IndexedDB 和兼容状态文件里的历史会被导入进去。确认每一条都
// 写进去以后才清掉 IndexedDB 里的副本；导入失败时这次继续用 IndexedDB，下次启动再试。

import type { HistoryItem } from "../types/domain.ts";
import * as web from "./historyIndexedDB.ts";
import type { HistoryPageCursor, HistoryPageResult } from "./historyIndexedDB.ts";
import {
  canQueryHistoryBySavedPath,
  canQueryStarredHistory,
  canUseHostLibrary,
  LibraryHistoryAll,
  LibraryHistoryBySavedPath,
  LibraryHistoryClear,
  LibraryHistoryDelete,
  LibraryHistoryDeleteBefore,
  LibraryHistoryMissing,
  LibraryHistoryPage,
  LibraryHistoryPut,
  LibraryHistoryStarred,
  LibraryMarkWebImported,
  LibraryStatus,
  LoadCompatibilityState,
} from "../platform/runtime/host.ts";

export type { HistoryPageCursor, HistoryPageResult } from "./historyIndexedDB.ts";

const TRUSTED_OUTPUT_ROOTS_KEY = "gptcodex.trustedOutputRoots";
const LEGACY_SHARED_API_KEY = "gptcodex.apiKey";
const DEFAULT_PAGE_SIZE = 24;
const PUT_BATCH_ITEMS = 100;
// 每批大约多少字符；内联图片按 base64 长度计，避免一次往宿主送太多数据。
const PUT_BATCH_CHARS = 12 * 1024 * 1024;
// 宿主迟迟不回应时不再等它，这次先用 WebView 的存储。
const LIBRARY_PROBE_TIMEOUT_MS = 15_000;

type HistoryBackend = {
  kind: "library" | "web";
  // 数据库已经接管全部历史（旧版数据导入完成）。
  complete: boolean;
};

let backendPromise: Promise<HistoryBackend> | null = null;
const pendingWrites = new Set<Promise<unknown>>();

export type WebHistoryImportState = {
  // 正在把旧版留在 WebView 里的历史导入数据库。
  running: boolean;
  // 这次启动导入了多少条。
  imported: number;
  // 导入没有完成，这次启动继续用 WebView 的存储。
  failed: boolean;
};

let importState: WebHistoryImportState = { running: false, imported: 0, failed: false };

// 第一次导入可能要把几百张图写成文件，界面据此提示用户稍等。
export function webHistoryImportState(): WebHistoryImportState {
  return { ...importState };
}

function historyBackend(): Promise<HistoryBackend> {
  if (!backendPromise) backendPromise = chooseHistoryBackend();
  return backendPromise;
}

// 只给测试用：下次调用时重新选择存储位置。
export function resetHistoryBackendForTests(): void {
  backendPromise = null;
  importState = { running: false, imported: 0, failed: false };
}

function trackWrite<T>(write: Promise<T>): Promise<T> {
  pendingWrites.add(write);
  const done = () => { pendingWrites.delete(write); };
  write.then(done, done);
  return write;
}

// 等正在进行的历史写入（含删除）结束，不管成败。兼容状态文件导出前用它，免得宿主从数据库
// 填历史时漏掉刚出的图。
export async function historyWritesSettled(): Promise<void> {
  while (pendingWrites.size > 0) {
    await Promise.allSettled(Array.from(pendingWrites));
  }
}

// 历史是否存在宿主的本地数据库里。第一次调用会顺带完成旧数据的导入。
export async function usesHistoryLibrary(): Promise<boolean> {
  return (await historyBackend()).kind === "library";
}

// 数据库是否已经包含全部历史；这时兼容状态文件里的历史由宿主从数据库填写。
export async function historyLibraryIsComplete(): Promise<boolean> {
  const backend = await historyBackend();
  return backend.kind === "library" && backend.complete;
}

async function chooseHistoryBackend(): Promise<HistoryBackend> {
  if (!canUseHostLibrary()) return { kind: "web", complete: false };
  let importedAt = 0;
  try {
    const status = await withTimeout(LibraryStatus(), LIBRARY_PROBE_TIMEOUT_MS);
    importedAt = Number(status?.webImportedAt) || 0;
  } catch (error) {
    warn("history library unavailable, keeping webview storage", error);
    return { kind: "web", complete: false };
  }
  if (importedAt > 0) {
    // 数据库早已接管。若某次启动没连上数据库，那次的新记录暂存在 WebView 里，这里补进去。
    await importLeftoverWebHistory(importedAt).catch((error) => {
      warn("could not move leftover webview history into the library", error);
    });
    return { kind: "library", complete: true };
  }
  try {
    return { kind: "library", complete: await importWebHistory() };
  } catch (error) {
    warn("could not import webview history, keeping webview storage", error);
    return { kind: "web", complete: false };
  }
}

// 第一次导入：IndexedDB 和兼容状态文件里的历史都写进数据库。全部确认写入后返回 true；
// IndexedDB 读不出来时返回 false，不做导入完成的标记，下次启动再导入一次。写入失败会抛错。
async function importWebHistory(): Promise<boolean> {
  importState = { running: true, imported: 0, failed: false };
  try {
    const webItems = await readWebHistory();
    const compat = await LoadCompatibilityState().catch(() => null);
    const compatImages = compatFullImages(compat);
    const items = mergeHistoryForImport(webItems ?? [], compatHistory(compat));
    await putHistoryAndVerify(items, async (id) => (webItems ? await webFullImage(id) : "") || compatImages.get(id) || "");
    importState = { ...importState, imported: items.length };
    if (!webItems) return false;
    await LibraryMarkWebImported();
    await web.clearHistoryStorage().catch(() => undefined);
    return true;
  } catch (error) {
    importState = { ...importState, failed: true };
    throw error;
  } finally {
    importState = { ...importState, running: false };
  }
}

// 导入之后又暂存进 IndexedDB 的记录：只补导入之后新建、数据库里还没有的条目。更早的条目
// 是导入时没清掉的副本，数据库里已经有了，或者后来被用户删了，不能再写回去。
async function importLeftoverWebHistory(importedAt: number): Promise<void> {
  const webItems = await readWebHistory();
  if (!webItems || webItems.length === 0) return;
  const fresh = mergeHistoryForImport(webItems.filter((item) => item.createdAt > importedAt), []);
  const missing = new Set(fresh.length > 0 ? await LibraryHistoryMissing(fresh.map((item) => item.id)) : []);
  await putHistoryAndVerify(fresh.filter((item) => missing.has(item.id)), webFullImage);
  await web.clearHistoryStorage();
}

async function readWebHistory(): Promise<HistoryItem[] | null> {
  try {
    return await web.loadAllHistory();
  } catch (error) {
    warn("could not read webview history", error);
    return null;
  }
}

function webFullImage(id: string): Promise<string> {
  return web.loadHistoryFullImage(id).catch(() => "");
}

function compatHistory(compat: unknown): unknown[] {
  const history = compat && typeof compat === "object" ? (compat as { history?: unknown }).history : null;
  return Array.isArray(history) ? history : [];
}

function compatFullImages(compat: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const entries = compat && typeof compat === "object" ? (compat as { historyFull?: unknown }).historyFull : null;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const id = typeof entry?.id === "string" ? entry.id.trim() : "";
    const imageB64 = typeof entry?.imageB64 === "string" ? entry.imageB64 : "";
    if (id && imageB64.trim()) out.set(id, imageB64);
  }
  return out;
}

// 合并两处的历史，同一条以 webItems 为准；没有 id 或时间的条目丢弃。
export function mergeHistoryForImport(webItems: unknown[], otherItems: unknown[]): HistoryItem[] {
  const byId = new Map<string, HistoryItem>();
  for (const raw of [...otherItems, ...webItems]) {
    const item = asStorableHistoryItem(raw);
    if (item) byId.set(item.id, item);
  }
  return Array.from(byId.values());
}

function asStorableHistoryItem(raw: unknown): HistoryItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as HistoryItem;
  const id = typeof item.id === "string" ? item.id.trim() : "";
  const createdAt = typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? Math.round(item.createdAt) : 0;
  if (!id || createdAt <= 0) return null;
  return { ...item, id, createdAt };
}

function hasImageFile(item: HistoryItem): boolean {
  return !!item.savedPath && !item.savedPath.startsWith("memory://");
}

// 发给宿主保存的样子：去掉只在这次运行里有效的 Blob 和媒体地址。
export function toStoredHistoryDoc(item: HistoryItem): Record<string, unknown> {
  const doc: Record<string, unknown> = { ...item, id: item.id.trim(), createdAt: Math.round(item.createdAt) };
  for (const key of ["imageBlob", "previewBlob", "searchText", "searchTokens"]) delete doc[key];
  if (hasImageFile(item) && !item.imageB64) {
    delete doc.imageId;
    delete doc.previewUrl;
    delete doc.fullUrl;
  }
  return doc;
}

function fromStoredHistoryDocs(raw: unknown[]): HistoryItem[] {
  const out: HistoryItem[] = [];
  for (const doc of raw) {
    const item = asStorableHistoryItem(doc);
    if (!item) continue;
    out.push(hasImageFile(item) && !item.imageB64
      ? { ...item, imageId: undefined, previewUrl: undefined, fullUrl: undefined }
      : item);
  }
  return out;
}

// 分批写入。loadImage 为还没有图片文件、也没带图片数据的条目取回整图，宿主会把它写成文件；
// 一次只读一张，几百张图的历史也不会一下子全读进内存。
async function putHistoryInBatches(items: HistoryItem[], loadImage?: (id: string) => Promise<string>): Promise<void> {
  let batch: Record<string, unknown>[] = [];
  let size = 0;
  for (const original of items) {
    let item = original;
    if (loadImage && !item.imageB64 && !hasImageFile(item)) {
      const imageB64 = await loadImage(item.id);
      if (imageB64) item = { ...item, imageB64 };
    }
    const weight = 2048 + (item.imageB64?.length ?? 0);
    if (batch.length > 0 && (batch.length >= PUT_BATCH_ITEMS || size + weight > PUT_BATCH_CHARS)) {
      await LibraryHistoryPut(batch);
      batch = [];
      size = 0;
    }
    batch.push(toStoredHistoryDoc(item));
    size += weight;
  }
  if (batch.length > 0) await LibraryHistoryPut(batch);
}

async function putHistoryAndVerify(items: HistoryItem[], loadImage: (id: string) => Promise<string>): Promise<void> {
  if (items.length === 0) return;
  await putHistoryInBatches(items, loadImage);
  const missing = await LibraryHistoryMissing(items.map((item) => item.id));
  if (missing.length > 0) {
    throw new Error(`${missing.length} history items did not reach the library`);
  }
}

export function persistHistoryItems(items: HistoryItem[]): Promise<void> {
  if (items.length === 0) return Promise.resolve();
  return trackWrite((async () => {
    if (await usesHistoryLibrary()) {
      await putHistoryInBatches(items.map(asStorableHistoryItem).filter((item): item is HistoryItem => item !== null));
      return;
    }
    await web.persistHistoryItems(items);
  })());
}

export async function persistHistoryItem(item: HistoryItem): Promise<void> {
  await persistHistoryItems([item]);
}

// 别的客户端留下的历史（兼容状态文件），整图单独给出。数据库里已有的条目保持原样：
// 兼容文件只带了每条记录的一部分字段，覆盖回去会丢东西。
export function persistImportedHistory(
  items: HistoryItem[],
  fullImages: Array<{ id: string; imageB64: string }>,
): Promise<void> {
  return trackWrite(persistImportedHistoryNow(items, fullImages));
}

async function persistImportedHistoryNow(
  items: HistoryItem[],
  fullImages: Array<{ id: string; imageB64: string }>,
): Promise<void> {
  if (await usesHistoryLibrary()) {
    const storable = mergeHistoryForImport(items, []);
    if (storable.length === 0) return;
    const missing = new Set(await LibraryHistoryMissing(storable.map((item) => item.id)));
    const images = new Map(fullImages.filter((image) => image?.id && image.imageB64?.trim()).map((image) => [image.id, image.imageB64]));
    await putHistoryInBatches(storable.filter((item) => missing.has(item.id)), async (id) => images.get(id) ?? "");
    return;
  }
  await web.persistHistoryItems(items);
  const images = [
    ...items
      .filter((item) => typeof item.imageB64 === "string" && item.imageB64.trim())
      .map((item) => ({ id: item.id, imageB64: item.imageB64 as string })),
    ...fullImages.filter((image) => image?.id && image.imageB64?.trim()),
  ];
  await web.persistHistoryFullImages(images);
}

// 数据库里的图片跟着条目一起保存（写成文件），不单独存放整图。
export async function loadHistoryFullImage(id: string): Promise<string> {
  if (await usesHistoryLibrary()) return "";
  return web.loadHistoryFullImage(id);
}

export function removeHistoryOlderThan(cutoff: number): Promise<string[]> {
  return trackWrite((async () => {
    if (await usesHistoryLibrary()) return LibraryHistoryDeleteBefore(cutoff);
    return web.removeHistoryOlderThan(cutoff);
  })());
}

export function removeHistoryItem(id: string): Promise<void> {
  return removeHistoryItems([id]);
}

// 批量删除：数据库一次调用删掉整批；WebView 的存储逐条删。
// 和单条删除一样只删记录，不动图片文件。
export function removeHistoryItems(ids: string[]): Promise<void> {
  const cleaned = Array.from(new Set(ids.filter((id) => typeof id === "string" && !!id.trim())));
  if (cleaned.length === 0) return Promise.resolve();
  return trackWrite((async () => {
    if (await usesHistoryLibrary()) {
      await LibraryHistoryDelete(cleaned);
      return;
    }
    for (const id of cleaned) await web.removeHistoryItem(id);
  })());
}

// 只看星标：能在存储层筛就在存储层筛，这样界面上还没翻到的旧记录也找得到。
// 宿主是数据库但没有这个方法（旧版 Android 壳）时返回 null，调用方退回只筛已加载的。
export async function loadStarredHistory(limit = 0): Promise<HistoryItem[] | null> {
  if (await usesHistoryLibrary()) {
    if (!canQueryStarredHistory()) return null;
    try {
      return fromStoredHistoryDocs(await LibraryHistoryStarred(limit));
    } catch (error) {
      warn("could not read starred history from the library", error);
      return null;
    }
  }
  try {
    return await web.loadStarredHistory(limit > 0 ? limit : undefined);
  } catch (error) {
    warn("could not read starred history", error);
    return null;
  }
}

// 按出图文件找一条记录（修改链用）。查不了或查不到都返回 null。
export async function loadHistoryBySavedPath(savedPath: string): Promise<HistoryItem | null> {
  const needle = savedPath?.trim();
  if (!needle) return null;
  if (await usesHistoryLibrary()) {
    if (!canQueryHistoryBySavedPath()) return null;
    try {
      const doc = await LibraryHistoryBySavedPath(needle);
      if (!doc) return null;
      return fromStoredHistoryDocs([doc])[0] ?? null;
    } catch (error) {
      warn("could not look up history by saved path", error);
      return null;
    }
  }
  try {
    return await web.loadHistoryBySavedPath(needle);
  } catch (error) {
    warn("could not look up history by saved path", error);
    return null;
  }
}

// 存储层能不能自己筛星标 / 按出图文件查；界面据此决定要不要提示「更早的记录没有加载」。
export async function historyStorageCanFilterStarred(): Promise<boolean> {
  if (await usesHistoryLibrary()) return canQueryStarredHistory();
  return true;
}

export async function historyStorageCanQuerySavedPath(): Promise<boolean> {
  if (await usesHistoryLibrary()) return canQueryHistoryBySavedPath();
  return true;
}

export function clearHistoryStorage(): Promise<string[]> {
  return trackWrite((async () => {
    if (await usesHistoryLibrary()) {
      const ids = await LibraryHistoryClear();
      // 导入后本该已经清空；万一当时没清掉，这里一并清掉，免得留下删不掉的副本。
      const webIDs = await web.clearHistoryStorage().catch(() => [] as string[]);
      return Array.from(new Set([...ids, ...webIDs]));
    }
    return web.clearHistoryStorage();
  })());
}

export async function loadAllHistory(limit?: number): Promise<HistoryItem[]> {
  if (await usesHistoryLibrary()) {
    const capped = typeof limit === "number" && Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
    return fromStoredHistoryDocs(await LibraryHistoryAll(capped));
  }
  return web.loadAllHistory(limit);
}

export async function loadHistoryPage(opts?: {
  cursor?: HistoryPageCursor | null;
  limit?: number;
}): Promise<HistoryPageResult> {
  if (await usesHistoryLibrary()) {
    const limit = typeof opts?.limit === "number" && Number.isFinite(opts.limit) && opts.limit > 0
      ? Math.floor(opts.limit)
      : DEFAULT_PAGE_SIZE;
    const cursor = opts?.cursor ? { createdAt: Math.round(opts.cursor.createdAt), id: opts.cursor.id } : null;
    const page = await LibraryHistoryPage(cursor, limit);
    return {
      items: fromStoredHistoryDocs(Array.isArray(page?.items) ? page.items : []),
      nextCursor: page?.nextCursor ?? null,
    };
  }
  return web.loadHistoryPage(opts);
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

function warn(message: string, error: unknown): void {
  if (typeof console !== "undefined") console.warn(message, error);
}

export function loadLegacySharedAPIKey(): string {
  try {
    return localStorage.getItem(LEGACY_SHARED_API_KEY) ?? "";
  } catch {
    return "";
  }
}

export function loadLegacyModeAPIKey(mode: "responses" | "images"): string {
  try {
    return localStorage.getItem(`gptcodex.${mode}.apiKey`) ?? "";
  } catch {
    return "";
  }
}

export function clearLegacyAPIKeys(): void {
  try {
    localStorage.removeItem(LEGACY_SHARED_API_KEY);
    localStorage.removeItem("gptcodex.responses.apiKey");
    localStorage.removeItem("gptcodex.images.apiKey");
  } catch {
    // ignore
  }
}

export function loadTrustedOutputRoots(): string[] {
  try {
    const raw = localStorage.getItem(TRUSTED_OUTPUT_ROOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string" && !!v.trim())
      : [];
  } catch {
    return [];
  }
}

export function rememberTrustedOutputRoot(root: string): string[] {
  const cleaned = root.trim();
  if (!cleaned) return loadTrustedOutputRoots();
  const next = Array.from(new Set([...loadTrustedOutputRoots(), cleaned]));
  try {
    localStorage.setItem(TRUSTED_OUTPUT_ROOTS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
