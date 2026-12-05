// The history list shows one entry per prompt, but the store pages through
// records (18 at a time on the desktop). A run of images with the same prompt
// can fill a whole page and add a single entry to the list, or none, so one
// "load more" keeps paging until the list has visibly grown.

export const HISTORY_ENTRIES_PER_LOAD = 18;
// Caps one request at 12 pages (216 records on the desktop) when every
// record shares a prompt; the next request carries on from there.
export const HISTORY_MAX_PAGES_PER_LOAD = 12;

export type HistoryPagingState = {
  // Records loaded so far.
  recordCount: number;
  hasMore: boolean;
  // Entries the list shows for those records.
  entryCount: number;
};

// Loads pages until `entries` more entries show, history runs out, a page
// brings nothing new, or `maxPages` pages have come in. Returns the number of
// pages requested.
export async function loadMoreHistoryEntries({
  loadPage,
  readState,
  entries = HISTORY_ENTRIES_PER_LOAD,
  maxPages = HISTORY_MAX_PAGES_PER_LOAD,
}: {
  loadPage: () => Promise<void>;
  readState: () => HistoryPagingState;
  entries?: number;
  maxPages?: number;
}): Promise<number> {
  let before = readState();
  if (!before.hasMore) return 0;
  const target = before.entryCount + entries;
  let pages = 0;
  while (pages < maxPages) {
    await loadPage();
    pages += 1;
    const after = readState();
    if (!after.hasMore || after.recordCount === before.recordCount || after.entryCount >= target) break;
    before = after;
  }
  return pages;
}
