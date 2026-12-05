import type { UpstreamProfile, UpstreamProvider } from "../types/domain";
import type { UpstreamModelCatalog, UpstreamModelDescriptor } from "./upstreamModels";
import { DEFAULT_IMAGE_MODEL, DEFAULT_TEXT_MODEL } from "../../../../shared/kernel/requestModel.js";

export const RECENT_MODEL_LIMIT = 6;
export const UPSTREAM_MODEL_ROW_LIMIT = 60;

// Google and Grok speak their own protocols, where an empty model falls
// through to the OpenAI default and fails, so they get an explicit id.
export function defaultImageModelFor(provider: UpstreamProvider): string {
  if (provider === "google") return "gemini-3.1-flash-image";
  if (provider === "grok") return "grok-imagine-image";
  return "";
}

// The profile field a generate request takes its model from. Responses sends
// textModelID (the image_generation tool runs under that model); the Images
// API, Google and Grok send imageModelID.
export type RequestModelField = "textModelID" | "imageModelID";

export type RequestModelSlot = {
  field: RequestModelField;
  // The stored value, trimmed. Empty means the request uses defaultId.
  value: string;
  defaultId: string;
  // What the next request sends.
  effective: string;
  // Google and Grok: the id their reset row writes instead of clearing the
  // field. Empty for OpenAI-compatible channels.
  recommended: string;
};

export function requestModelSlot(
  profile: Pick<UpstreamProfile, "provider" | "apiMode" | "textModelID" | "imageModelID">,
): RequestModelSlot {
  const provider = profile.provider ?? "openai";
  if (provider === "openai" && profile.apiMode === "responses") {
    const value = (profile.textModelID ?? "").trim();
    return { field: "textModelID", value, defaultId: DEFAULT_TEXT_MODEL, effective: value || DEFAULT_TEXT_MODEL, recommended: "" };
  }
  const value = (profile.imageModelID ?? "").trim();
  return {
    field: "imageModelID",
    value,
    defaultId: DEFAULT_IMAGE_MODEL,
    effective: value || DEFAULT_IMAGE_MODEL,
    recommended: defaultImageModelFor(provider),
  };
}

export type ModelChoiceRow = {
  // reset: back to the default (or the recommended id on Google / Grok).
  // recent: the current model and earlier picks. upstream: from /v1/models.
  // custom: the typed text, when nothing listed matches it exactly.
  kind: "reset" | "recent" | "upstream" | "custom";
  // The id the row shows.
  id: string;
  // What choosing the row writes to the profile field ("" clears it).
  pick: string;
  current: boolean;
};

export type ModelChoices = {
  rows: ModelChoiceRow[];
  // Upstream matches cut off by UPSTREAM_MODEL_ROW_LIMIT.
  hiddenUpstream: number;
};

function sameId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// Responses needs a text model to run the image tool; every other mode wants
// an image model. Relays that name models oddly fall back to the full list.
export function slotUpstreamModels(slot: RequestModelSlot, catalog: UpstreamModelCatalog | null): UpstreamModelDescriptor[] {
  if (!catalog) return [];
  const preferred = slot.field === "textModelID" ? catalog.text : catalog.image;
  return preferred.length > 0 ? preferred : catalog.all;
}

export function buildModelChoices(
  slot: RequestModelSlot,
  catalog: UpstreamModelCatalog | null,
  storedRecent: readonly string[],
  query: string,
): ModelChoices {
  const typed = query.trim();
  const needle = typed.toLowerCase();
  const matches = (...texts: string[]) => !needle || texts.some((text) => text.toLowerCase().includes(needle));
  const rows: ModelChoiceRow[] = [];

  // The reset row stands for its id everywhere: an explicit default id checks
  // it too, and that id is not repeated under recent or upstream.
  const resetId = slot.recommended || slot.defaultId;
  if (matches(resetId, slot.recommended ? "推荐" : "默认")) {
    rows.push({
      kind: "reset",
      id: resetId,
      pick: slot.recommended,
      current: slot.recommended ? sameId(slot.value, slot.recommended) : !slot.value || sameId(slot.value, slot.defaultId),
    });
  }

  // The current model leads the recent list: it is the latest pick.
  const recent: string[] = [];
  for (const raw of [slot.value, ...storedRecent]) {
    const id = raw.trim();
    if (!id || sameId(id, resetId) || recent.some((seen) => sameId(seen, id))) continue;
    recent.push(id);
    if (recent.length >= RECENT_MODEL_LIMIT) break;
  }
  for (const id of recent) {
    if (matches(id)) rows.push({ kind: "recent", id, pick: id, current: sameId(id, slot.value) });
  }

  const upstream = slotUpstreamModels(slot, catalog);
  const listed = (id: string) => sameId(id, resetId) || recent.some((seen) => sameId(seen, id));
  const upstreamMatches = upstream.filter((model) => !listed(model.id) && matches(model.id, model.displayName));
  for (const model of upstreamMatches.slice(0, UPSTREAM_MODEL_ROW_LIMIT)) {
    rows.push({ kind: "upstream", id: model.id, pick: model.id, current: sameId(model.id, slot.value) });
  }

  const known = [resetId, ...recent, ...upstream.map((model) => model.id)];
  if (typed && !known.some((id) => sameId(id, typed))) {
    rows.push({ kind: "custom", id: typed, pick: typed, current: false });
  }

  return { rows, hiddenUpstream: Math.max(0, upstreamMatches.length - UPSTREAM_MODEL_ROW_LIMIT) };
}

// The row Enter takes before the arrow keys move: the listed exact match or
// the first row while searching, otherwise the current model. The typed-id
// row always equals the query, so it only wins when nothing else matches.
export function defaultActiveRow(rows: readonly ModelChoiceRow[], query: string): number {
  const typed = query.trim();
  if (typed) {
    const exact = rows.findIndex((row) => row.kind !== "custom" && sameId(row.id, typed));
    return exact >= 0 ? exact : rows.length > 0 ? 0 : -1;
  }
  return rows.findIndex((row) => row.current);
}

// Most recent first, no duplicates, empty ids ignored.
export function rememberRecentModel(list: readonly string[], id: string, limit = RECENT_MODEL_LIMIT): string[] {
  const trimmed = id.trim();
  const rest = list.filter((item) => item.trim() && !sameId(item, trimmed));
  return (trimmed ? [trimmed, ...rest] : rest).slice(0, limit);
}
