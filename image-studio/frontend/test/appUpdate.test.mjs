import assert from "node:assert/strict";
import test from "node:test";

const appUpdate = await import("../src/lib/appUpdate.ts");

test("same core release and CI build does not count as update", () => {
  const normalized = appUpdate.normalizeAppUpdateInfo({
    currentVersion: "1.1.13-ci.49.1+4c4e3507d6ca",
    latestVersion: "1.1.13",
    releaseTag: "v1.1.13",
    releaseURL: "https://example.com/releases/v1.1.13",
    hasUpdate: true,
  });
  assert.ok(normalized);
  assert.equal(normalized.hasUpdate, false);
});

test("newer patch release still counts as update", () => {
  const normalized = appUpdate.normalizeAppUpdateInfo({
    currentVersion: "1.1.13-ci.49.1+4c4e3507d6ca",
    latestVersion: "1.1.14",
    releaseTag: "v1.1.14",
    releaseURL: "https://example.com/releases/v1.1.14",
    hasUpdate: true,
  });
  assert.ok(normalized);
  assert.equal(normalized.hasUpdate, true);
});

test("versions compare by number, not as text", () => {
  assert.equal(appUpdate.compareAppVersions("1.9.1", "1.9.0"), 1);
  assert.equal(appUpdate.compareAppVersions("1.9.0", "1.10.0"), -1);
  assert.equal(appUpdate.compareAppVersions("v2.0.0", "1.99.99"), 1);
  assert.equal(appUpdate.compareAppVersions("1.9.1", "v1.9.1"), 0);
  // 只看 x.y.z：同一版本的 CI 构建算一样。
  assert.equal(appUpdate.compareAppVersions("1.9.1-ci.3.1+abc", "1.9.1"), 0);
  // 认不出来的不算新也不算旧。
  assert.equal(appUpdate.compareAppVersions("", "1.9.1"), 0);
  assert.equal(appUpdate.compareAppVersions("latest", "1.9.1"), 0);
});

test("manifest updates keep the in-app install fields", () => {
  const normalized = appUpdate.normalizeAppUpdateInfo({
    currentVersion: "1.3.6",
    latestVersion: "1.4.0",
    releaseTag: "v1.4.0",
    releaseURL: "https://example.com/releases/v1.4.0",
    hasUpdate: true,
    source: "manifest",
    installKind: "windows-installer",
    canInstall: true,
    required: true,
    downloadSize: 12345678.9,
  });
  assert.ok(normalized);
  assert.equal(normalized.source, "manifest");
  assert.equal(normalized.installKind, "windows-installer");
  assert.equal(normalized.canInstall, true);
  assert.equal(normalized.required, true);
  assert.equal(normalized.downloadSize, 12345678);
  assert.equal(normalized.manualReason, "");
});

test("GitHub fallback results default to a manual download", () => {
  const normalized = appUpdate.normalizeAppUpdateInfo({
    currentVersion: "1.3.6",
    latestVersion: "1.4.0",
    releaseTag: "v1.4.0",
    releaseURL: "https://example.com/releases/v1.4.0",
    hasUpdate: true,
    source: "somewhere",
    downloadSize: -1,
  });
  assert.ok(normalized);
  assert.equal(normalized.source, "");
  assert.equal(normalized.canInstall, false);
  assert.equal(normalized.required, false);
  assert.equal(normalized.downloadSize, 0);
});

test("a CI build of the latest release offers no install", () => {
  const normalized = appUpdate.normalizeAppUpdateInfo({
    currentVersion: "1.4.0-ci.3.1+abc",
    latestVersion: "1.4.0",
    releaseTag: "v1.4.0",
    releaseURL: "https://example.com/releases/v1.4.0",
    hasUpdate: true,
    canInstall: true,
    required: true,
  });
  assert.ok(normalized);
  assert.equal(normalized.hasUpdate, false);
  assert.equal(normalized.canInstall, false);
  assert.equal(normalized.required, false);
});

test("update status falls back to idle for unknown input", () => {
  assert.deepEqual(appUpdate.normalizeAppUpdateStatus(null), appUpdate.IDLE_APP_UPDATE_STATUS);
  const status = appUpdate.normalizeAppUpdateStatus({ phase: "exploding", received: -5, total: "10" });
  assert.equal(status.phase, "idle");
  assert.equal(status.received, 0);
  assert.equal(status.total, 0);
});

test("download progress and busy phases", () => {
  const downloading = appUpdate.normalizeAppUpdateStatus({ phase: "downloading", version: "1.4.0", received: 512, total: 2048 });
  assert.equal(appUpdate.isAppUpdateBusy(downloading), true);
  assert.equal(appUpdate.appUpdateProgressPercent(downloading), 25);
  assert.equal(appUpdate.appUpdateProgressPercent({ ...downloading, total: 0 }), null);
  assert.equal(appUpdate.appUpdateProgressPercent({ ...downloading, received: 4096 }), 100);
  assert.equal(appUpdate.isAppUpdateBusy({ ...downloading, phase: "installing" }), true);
  assert.equal(appUpdate.isAppUpdateBusy({ ...downloading, phase: "ready" }), false);
  assert.equal(appUpdate.isAppUpdateBusy({ ...downloading, phase: "error" }), false);
});

test("update sizes read naturally", () => {
  assert.equal(appUpdate.formatUpdateSize(0), "");
  assert.equal(appUpdate.formatUpdateSize(900), "900 B");
  assert.equal(appUpdate.formatUpdateSize(1536), "1.5 KB");
  assert.equal(appUpdate.formatUpdateSize(18_206_208), "17.4 MB");
});

test("release dates show as a local calendar date", () => {
  // Times without an offset are local, so these hold in every time zone.
  assert.equal(appUpdate.formatReleaseDate("2026-12-01T12:00:00"), "2026-12-01");
  assert.equal(appUpdate.formatReleaseDate(" 2026-03-09T08:05:00 "), "2026-03-09");
  assert.match(appUpdate.formatReleaseDate("2026-12-01T12:00:00Z"), /^2026-12-0[12]$/);
  assert.equal(appUpdate.formatReleaseDate(""), "");
  assert.equal(appUpdate.formatReleaseDate(undefined), "");
  assert.equal(appUpdate.formatReleaseDate("not a date"), "");
});

test("update outcome becomes a toast once there is a result", () => {
  assert.equal(appUpdate.appUpdateOutcomeToast(appUpdate.normalizeAppUpdateOutcome(null)), null);
  assert.equal(appUpdate.appUpdateOutcomeToast(appUpdate.normalizeAppUpdateOutcome({ result: "updated" })), null);
  assert.deepEqual(
    appUpdate.appUpdateOutcomeToast(appUpdate.normalizeAppUpdateOutcome({ result: "updated", fromVersion: "1.3.6", toVersion: "1.4.0", currentVersion: "1.4.0" })),
    { text: "已更新到 v1.4.0", kind: "success" },
  );
  const renamed = appUpdate.appUpdateOutcomeToast(appUpdate.normalizeAppUpdateOutcome({ result: "updated", fromVersion: "1.4.1", toVersion: "1.4.2", currentVersion: "1.4.2", renamedTo: " image-studio-1.4.2-windows-amd64.exe " }));
  assert.equal(renamed.kind, "success");
  assert.match(renamed.text, /^已更新到 v1\.4\.2。程序文件已改名为 image-studio-1\.4\.2-windows-amd64\.exe，还在原来的文件夹里/);
  const failed = appUpdate.appUpdateOutcomeToast(appUpdate.normalizeAppUpdateOutcome({ result: "failed", fromVersion: "1.3.6", toVersion: "1.4.0", currentVersion: "1.3.6" }));
  assert.equal(failed.kind, "warn");
  assert.match(failed.text, /v1\.4\.0 没有完成，当前仍是 v1\.3\.6/);
});
