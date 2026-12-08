import assert from "node:assert/strict";
import test from "node:test";

const {
  createReleaseHistoryCache,
  normalizeAppReleaseHistory,
  releaseTitleSummary,
  releasesBetween,
  updateNotesEntries,
} = await import("../src/lib/releaseHistory.ts");

function entry(version, extra = {}) {
  return { version, tag: `v${version}`, title: `v${version}`, publishedAt: "2026-12-01T00:00:00Z", body: `notes ${version}`, releaseURL: `https://example.com/v${version}`, ...extra };
}

test("history is sorted newest first, deduplicated and cleaned up", () => {
  const history = normalizeAppReleaseHistory({
    currentVersion: " 1.8.0 ",
    releases: [entry("1.8.0"), entry("1.10.0"), entry("1.9.1"), entry("1.9.1", { body: "duplicate" }), { version: "latest" }, null, entry("v1.9.0")],
  });
  assert.equal(history.currentVersion, "1.8.0");
  assert.deepEqual(history.releases.map((release) => release.version), ["1.10.0", "1.9.1", "1.9.0", "1.8.0"]);
  // 同一个版本只留第一个。
  assert.equal(history.releases[1].body, "notes 1.9.1");
  assert.equal(normalizeAppReleaseHistory(null), null);
  assert.deepEqual(normalizeAppReleaseHistory({}).releases, []);
});

test("the update dialog lists every version after the installed one up to the latest", () => {
  const { releases } = normalizeAppReleaseHistory({ releases: ["1.9.2", "1.9.1", "1.9.0", "1.8.1", "1.8.0", "1.7.1"].map((v) => entry(v)) });
  assert.deepEqual(releasesBetween(releases, "1.8.0", "1.9.1").map((release) => release.version), ["1.9.1", "1.9.0", "1.8.1"]);
  // 同一个版本的 CI 构建算已经装上了。
  assert.deepEqual(releasesBetween(releases, "1.9.0-ci.3.1+abc", "1.9.1").map((release) => release.version), ["1.9.1"]);
  assert.deepEqual(releasesBetween(releases, "1.9.2", "1.9.2"), []);
});

test("release titles keep only the words after the version", () => {
  assert.deepEqual(releaseTitleSummary("v1.9.1 — 一键清空提示词 / Clear the prompt in one click", "1.9.1"), { zh: "一键清空提示词", en: "Clear the prompt in one click" });
  assert.deepEqual(releaseTitleSummary("v1.3.4 — GPT Image 2.6 GIF/SVG 与动画预览", "1.3.4"), { zh: "GPT Image 2.6 GIF/SVG 与动画预览", en: "" });
  assert.deepEqual(releaseTitleSummary("v1.3.3-完成了一些许愿池中的愿望", "1.3.3"), { zh: "完成了一些许愿池中的愿望", en: "" });
  assert.deepEqual(releaseTitleSummary("v0.1.0 — Initial release", "0.1.0"), { zh: "Initial release", en: "Initial release" });
  assert.deepEqual(releaseTitleSummary("v1.0.5", "1.0.5"), { zh: "", en: "" });
  assert.deepEqual(releaseTitleSummary("", "1.0.5"), { zh: "", en: "" });
});

test("the history cache shares one request and keeps the result for ten minutes", async () => {
  let time = 0;
  let calls = 0;
  const cache = createReleaseHistoryCache(async () => {
    calls += 1;
    return { currentVersion: "1.9.1", releases: [entry("1.9.1")] };
  }, () => time);
  assert.equal(cache.peek(), null);
  const [first, second] = await Promise.all([cache.get(), cache.get()]);
  assert.equal(calls, 1);
  assert.equal(first, second);
  assert.equal(cache.peek().releases[0].version, "1.9.1");
  time += 9 * 60 * 1000;
  await cache.get();
  assert.equal(calls, 1);
  time += 2 * 60 * 1000;
  assert.equal(cache.peek(), null);
  await cache.get();
  assert.equal(calls, 2);
  await cache.get(true);
  assert.equal(calls, 3);
});

test("a failed or empty history read is reported and retried next time", async () => {
  let answer = async () => {
    throw new Error("无法获取版本历史（r2: HTTP 404）");
  };
  const cache = createReleaseHistoryCache(() => answer());
  await assert.rejects(cache.get(), /无法获取版本历史/);
  answer = async () => ({ releases: [] });
  await assert.rejects(cache.get(), /没有读到版本历史/);
  answer = async () => ({ releases: [entry("1.9.1")] });
  assert.equal((await cache.get()).releases.length, 1);
});

test("update notes start with the latest release and add the skipped versions from the history", () => {
  const latest = { version: "1.9.1", publishedAt: "2026-12-08T02:56:12Z", body: "from the manifest", releaseURL: "https://example.com/v1.9.1" };
  const { releases } = normalizeAppReleaseHistory({ releases: ["1.9.1", "1.9.0", "1.8.1", "1.8.0", "1.7.1"].map((v) => entry(v)) });
  const entries = updateNotesEntries(latest, "1.8.0", releases);
  assert.deepEqual(entries.map((item) => item.version), ["1.9.1", "1.9.0", "1.8.1"]);
  // 最新版本用这次检查拿到的说明。
  assert.equal(entries[0].body, "from the manifest");
  assert.equal(entries[1].body, "notes 1.9.0");
  // 没读到版本历史，或者版本历史还没有最新版本时，照样有最新版本这一条。
  assert.deepEqual(updateNotesEntries(latest, "1.8.0", null).map((item) => item.version), ["1.9.1"]);
  const behind = normalizeAppReleaseHistory({ releases: ["1.9.0", "1.8.1"].map((v) => entry(v)) }).releases;
  assert.deepEqual(updateNotesEntries(latest, "1.8.0", behind).map((item) => item.version), ["1.9.1", "1.9.0", "1.8.1"]);
});

test("the history window opens the installed version, or the newest when it is not listed", async () => {
  const { defaultOpenRelease, isInstalledRelease } = await import("../src/lib/releaseHistory.ts");
  const { releases } = normalizeAppReleaseHistory({ releases: ["1.9.1", "1.9.0", "1.8.1"].map((v) => entry(v)) });
  assert.equal(defaultOpenRelease(releases, "1.9.0"), "1.9.0");
  // CI 构建算作它的正式版本。
  assert.equal(defaultOpenRelease(releases, "1.9.0-ci.3.1+abc"), "1.9.0");
  assert.equal(defaultOpenRelease(releases, "2.0.0-dev"), "1.9.1");
  assert.equal(defaultOpenRelease(releases, ""), "1.9.1");
  assert.equal(defaultOpenRelease([], "1.9.0"), "");
  assert.equal(isInstalledRelease("1.9.1", "v1.9.1"), true);
  assert.equal(isInstalledRelease("1.9.1", "1.9.0"), false);
  assert.equal(isInstalledRelease("1.9.1", "dev"), false);
});
