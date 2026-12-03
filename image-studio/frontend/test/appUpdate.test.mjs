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
