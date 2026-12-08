import type { AppReleaseEntry, AppReleaseHistory } from "../types/domain";
import { compareAppVersions, semverCore } from "./appUpdate.ts";

// 版本历史：宿主读签名的 changelog.json，这里整理成新的在前、去重后的列表，
// 并给更新窗口挑出“当前版本之后、最新版本为止”的那几个版本。

export function normalizeAppReleaseHistory(raw: unknown): AppReleaseHistory | null {
  if (!raw || typeof raw !== "object") return null;
  const fields = raw as Record<string, unknown>;
  const list = Array.isArray(fields.releases) ? fields.releases : [];
  const seen = new Set<string>();
  const releases: AppReleaseEntry[] = [];
  for (const item of list) {
    const entry = normalizeAppReleaseEntry(item);
    if (!entry || seen.has(entry.version)) continue;
    seen.add(entry.version);
    releases.push(entry);
  }
  releases.sort((a, b) => compareAppVersions(b.version, a.version));
  return { currentVersion: trimmedString(fields.currentVersion), releases };
}

function normalizeAppReleaseEntry(raw: unknown): AppReleaseEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const fields = raw as Record<string, unknown>;
  const version = semverCore(trimmedString(fields.version));
  if (!version) return null;
  return {
    version,
    tag: trimmedString(fields.tag) || `v${version}`,
    title: trimmedString(fields.title),
    publishedAt: trimmedString(fields.publishedAt),
    body: trimmedString(fields.body),
    releaseURL: trimmedString(fields.releaseURL),
  };
}

// 更新窗口里要看的版本：比当前版本新、不比最新版本新，新的在前。
export function releasesBetween(releases: readonly AppReleaseEntry[], currentVersion: string, latestVersion: string): AppReleaseEntry[] {
  return releases.filter(
    (release) => compareAppVersions(release.version, currentVersion) > 0 && compareAppVersions(release.version, latestVersion) <= 0,
  );
}

// 读不到版本历史时让用户去这里看。
export const RELEASES_PAGE_URL = "https://github.com/RoseKhlifa/Image-Studio/releases";

// 是不是装着的这个版本；CI 构建（1.9.1-ci.3+abc）算作它的正式版本。
export function isInstalledRelease(version: string, currentVersion: string): boolean {
  const current = semverCore(currentVersion);
  return current !== "" && semverCore(version) === current;
}

// 版本历史窗口打开时展开的版本：装着的那个；它不在列表里（比如开发版）就展开最新的。
export function defaultOpenRelease(releases: readonly AppReleaseEntry[], currentVersion: string): string {
  const installed = releases.find((release) => isInstalledRelease(release.version, currentVersion));
  return (installed ?? releases[0])?.version ?? "";
}

export type UpdateNotesEntry = {
  version: string;
  publishedAt: string;
  body: string;
  releaseURL: string;
};

// 更新窗口按版本列出的更新说明。最新版本用这次检查拿到的说明（版本历史可能还没跟上），
// 后面接上版本历史里装上的版本之后的那些。版本历史没读到时只有最新版本这一条。
export function updateNotesEntries(
  latest: UpdateNotesEntry,
  currentVersion: string,
  releases: readonly AppReleaseEntry[] | null,
): UpdateNotesEntry[] {
  const older = (releases ? releasesBetween(releases, currentVersion, latest.version) : [])
    .filter((release) => compareAppVersions(release.version, latest.version) < 0)
    .map(({ version, publishedAt, body, releaseURL }) => ({ version, publishedAt, body, releaseURL }));
  return [latest, ...older];
}

// 标题里版本号后面的那句话，例如“一键清空提示词”。“中文 / English”拆成两半；
// 只有中文的英文那边留空，只有英文的两边都用它。只写了版本号的标题两边都是空的。
export function releaseTitleSummary(title: string, version: string): { zh: string; en: string } {
  const rest = title.trim().replace(new RegExp(`^v?${escapeRegExp(version)}`, "i"), "").replace(/^[\s—–:：-]+/, "").trim();
  if (!rest) return { zh: "", en: "" };
  const halves = rest.split(/\s+\/\s+/);
  if (halves.length === 2 && HAN.test(halves[0]) && !HAN.test(halves[1])) {
    return { zh: halves[0].trim(), en: halves[1].trim() };
  }
  return HAN.test(rest) ? { zh: rest, en: "" } : { zh: rest, en: rest };
}

const HAN = /\p{Script=Han}/u;

// 读一次的结果留 10 分钟：更新窗口和版本历史窗口共用，同一时间只发一个请求。
const CACHE_MS = 10 * 60 * 1000;

export type ReleaseHistoryLoader = () => Promise<unknown>;

export function createReleaseHistoryCache(load: ReleaseHistoryLoader, now: () => number = Date.now) {
  let cached: { history: AppReleaseHistory; at: number } | null = null;
  let pending: Promise<AppReleaseHistory> | null = null;

  function peek(): AppReleaseHistory | null {
    return cached && now() - cached.at < CACHE_MS ? cached.history : null;
  }

  function get(force = false): Promise<AppReleaseHistory> {
    const fresh = force ? null : peek();
    if (fresh) return Promise.resolve(fresh);
    if (!pending) {
      pending = load()
        .then((raw) => {
          const history = normalizeAppReleaseHistory(raw);
          if (!history || history.releases.length === 0) throw new Error("没有读到版本历史");
          cached = { history, at: now() };
          return history;
        })
        .finally(() => {
          pending = null;
        });
    }
    return pending;
  }

  return { peek, get };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function trimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
