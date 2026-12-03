import assert from "node:assert/strict";
import test from "node:test";
import { formatStorageBytes, LOW_QUOTA_BYTES, storageWarningText } from "../src/lib/storageHealth.ts";

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

test("free space is shown in MB below a gigabyte and in GB above", () => {
  assert.equal(formatStorageBytes(800 * MiB), "800 MB");
  assert.equal(formatStorageBytes(3.25 * GiB), "3.3 GB");
  assert.equal(formatStorageBytes(10), "1 MB");
  assert.equal(formatStorageBytes(-5), "1 MB");
});

test("the host's disk report names each disk that is running out", () => {
  assert.equal(storageWarningText({ volumes: [{ path: "C:\\Users\\me\\Documents\\Image Studio", freeBytes: 50 * GiB, totalBytes: 500 * GiB, low: false }], lowSpaceBytes: GiB, low: false }, null), null);
  const text = storageWarningText({
    volumes: [
      { path: "C:\\Users\\me\\Documents\\Image Studio", freeBytes: 700 * MiB, totalBytes: 120 * GiB, low: true },
      { path: "d:\\Pictures", freeBytes: 200 * MiB, totalBytes: 1000 * GiB, low: true },
      { path: "/home/me/Image Studio", freeBytes: 100 * MiB, totalBytes: 64 * GiB, low: true },
    ],
    lowSpaceBytes: GiB,
    low: true,
  }, null);
  assert.match(text, /C 盘只剩 700 MB/);
  assert.match(text, /D 盘只剩 200 MB/);
  assert.match(text, /“\/home\/me\/Image Studio”所在的磁盘只剩 100 MB/);
});

test("without a host report the page's storage quota is used", () => {
  assert.equal(storageWarningText(null, null), null);
  assert.equal(storageWarningText(null, { usage: 10 * MiB, quota: 0 }), null);
  assert.equal(storageWarningText(null, { usage: 10 * MiB, quota: 10 * MiB + LOW_QUOTA_BYTES }), null);
  assert.match(storageWarningText(null, { usage: 900 * MiB, quota: GiB }), /只剩 124 MB/);
});
