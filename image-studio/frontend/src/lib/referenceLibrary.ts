// 常用参考图（素材库）：反复要用的商品图、角色图存一份在应用自己的导入目录里，
// 之后直接从素材库加进图生图，不用每次重新找文件。
// 这里只有数据和纯函数，复制图片、取缩略图在 state/studioStore.workflow.ts。

export type ReferenceCategory = "character" | "product" | "scene" | "style" | "other";

export type ReferenceCategoryOption = {
  id: ReferenceCategory;
  label: string;
};

// 这个顺序就是分类切换和管理列表里的顺序。
export const REFERENCE_CATEGORIES: readonly ReferenceCategoryOption[] = [
  { id: "character", label: "角色" },
  { id: "product", label: "商品" },
  { id: "scene", label: "场景" },
  { id: "style", label: "风格" },
  { id: "other", label: "其他" },
];

export const DEFAULT_REFERENCE_CATEGORY: ReferenceCategory = "other";
export const MAX_REFERENCE_ITEMS = 200;
export const MAX_REFERENCE_NAME_LENGTH = 40;
export const REFERENCE_LIBRARY_KEY = "gptcodex.referenceLibrary";

export type ReferenceItem = {
  id: string;
  name: string;
  category: ReferenceCategory;
  // 应用导入目录里那份拷贝的路径，原图被删也还在。
  path: string;
  imageId?: string;
  previewWidth?: number;
  previewHeight?: number;
  createdAt: number;
  lastUsedAt?: number;
};

const CATEGORY_IDS = new Set<string>(REFERENCE_CATEGORIES.map((item) => item.id));

export function referenceCategoryLabel(category: ReferenceCategory): string {
  return REFERENCE_CATEGORIES.find((item) => item.id === category)?.label ?? category;
}

export function normalizeReferenceCategory(value: unknown): ReferenceCategory {
  return typeof value === "string" && CATEGORY_IDS.has(value) ? (value as ReferenceCategory) : DEFAULT_REFERENCE_CATEGORY;
}

export function normalizeReferenceName(value: unknown): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text.length > MAX_REFERENCE_NAME_LENGTH ? text.slice(0, MAX_REFERENCE_NAME_LENGTH) : text;
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

// 没有 id 或没有路径的条目留不住，直接丢掉。
export function normalizeReferenceItem(raw: unknown): ReferenceItem | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const id = typeof source.id === "string" ? source.id.trim() : "";
  const path = typeof source.path === "string" ? source.path.trim() : "";
  if (!id || !path) return null;
  const createdAt = positiveNumber(source.createdAt) ?? Date.now();
  const item: ReferenceItem = {
    id,
    name: normalizeReferenceName(source.name) || fileNameWithoutExtension(path) || "参考图",
    category: normalizeReferenceCategory(source.category),
    path,
    createdAt,
  };
  if (typeof source.imageId === "string" && source.imageId.trim()) item.imageId = source.imageId.trim();
  const width = positiveNumber(source.previewWidth);
  const height = positiveNumber(source.previewHeight);
  const lastUsedAt = positiveNumber(source.lastUsedAt);
  if (width) item.previewWidth = width;
  if (height) item.previewHeight = height;
  if (lastUsedAt) item.lastUsedAt = lastUsedAt;
  return item;
}

// 最近用过的排前面，没用过的按收藏时间。
export function sortReferenceItems(items: readonly ReferenceItem[]): ReferenceItem[] {
  return [...items].sort((a, b) => {
    const left = Math.max(a.lastUsedAt ?? 0, a.createdAt);
    const right = Math.max(b.lastUsedAt ?? 0, b.createdAt);
    if (right !== left) return right - left;
    if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function normalizeReferenceLibrary(raw: unknown): ReferenceItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: ReferenceItem[] = [];
  for (const entry of raw) {
    const item = normalizeReferenceItem(entry);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  // 超出上限时丢最旧的。
  return sortReferenceItems(items).slice(0, MAX_REFERENCE_ITEMS);
}

export function isReferenceLibraryFull(items: readonly ReferenceItem[]): boolean {
  return items.length >= MAX_REFERENCE_ITEMS;
}

export function addReferenceItem(items: readonly ReferenceItem[], item: ReferenceItem): ReferenceItem[] {
  const normalized = normalizeReferenceItem(item);
  if (!normalized) return [...items];
  const rest = items.filter((entry) => entry.id !== normalized.id);
  return sortReferenceItems([normalized, ...rest]).slice(0, MAX_REFERENCE_ITEMS);
}

export function updateReferenceItem(
  items: readonly ReferenceItem[],
  id: string,
  patch: { name?: string; category?: ReferenceCategory },
): ReferenceItem[] {
  return items.map((item) => {
    if (item.id !== id) return item;
    const next = { ...item };
    const name = normalizeReferenceName(patch.name);
    // 改名留空就当没改，不要变成无名条目。
    if (patch.name !== undefined && name) next.name = name;
    if (patch.category !== undefined) next.category = normalizeReferenceCategory(patch.category);
    return next;
  });
}

export function removeReferenceItem(items: readonly ReferenceItem[], id: string): ReferenceItem[] {
  return items.filter((item) => item.id !== id);
}

export function touchReferenceItem(items: readonly ReferenceItem[], id: string, now: number): ReferenceItem[] {
  return items.map((item) => (item.id === id ? { ...item, lastUsedAt: now } : item));
}

export function filterReferencesByCategory(
  items: readonly ReferenceItem[],
  category: ReferenceCategory | "all",
): ReferenceItem[] {
  return category === "all" ? [...items] : items.filter((item) => item.category === category);
}

export function countReferencesByCategory(items: readonly ReferenceItem[]): Record<ReferenceCategory, number> {
  const counts = { character: 0, product: 0, scene: 0, style: 0, other: 0 } as Record<ReferenceCategory, number>;
  for (const item of items) counts[item.category] += 1;
  return counts;
}

export function fileNameWithoutExtension(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return (dot > 0 ? base.slice(0, dot) : base).trim();
}

// 收藏对话框的默认名字：提示词开头一小段，没有提示词就用文件名。
export function defaultReferenceName(input: { prompt?: string; path?: string; fileName?: string }): string {
  const prompt = (input.prompt ?? "").replace(/\s+/g, " ").trim();
  if (prompt) {
    const head = prompt.split(/[，。；！？,.;!?]/).find((part) => part.trim()) ?? prompt;
    const text = head.trim() || prompt;
    return normalizeReferenceName([...text].slice(0, 12).join(""));
  }
  const fromFile = input.fileName ? fileNameWithoutExtension(input.fileName) : "";
  if (fromFile) return normalizeReferenceName(fromFile);
  const fromPath = input.path ? fileNameWithoutExtension(input.path) : "";
  return normalizeReferenceName(fromPath) || "参考图";
}

export function readStoredReferenceLibrary(): ReferenceItem[] {
  try {
    const raw = localStorage.getItem(REFERENCE_LIBRARY_KEY);
    return raw ? normalizeReferenceLibrary(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function writeStoredReferenceLibrary(items: readonly ReferenceItem[]): void {
  try {
    localStorage.setItem(REFERENCE_LIBRARY_KEY, JSON.stringify(items));
  } catch {
    // 存储被占满或被禁用时，这次运行里的素材库照常用。
  }
}
