import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const realWindow = globalThis.window;

function installWindow(href = "http://wails.localhost/") {
  globalThis.window = {
    location: { href },
  };
}

function restoreWindow() {
  globalThis.window = realWindow;
}

test("buildHistoryItemDragExport prefers the saved file path for desktop file drags", async () => {
  installWindow();
  try {
    const dragExport = await import(`../src/lib/dragExport.ts?drag-export-test=${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const spec = dragExport.buildHistoryItemDragExport({
      id: "result-12345678",
      mode: "generate",
      outputFormat: "png",
      savedPath: "/tmp/image-generate-cat.png",
      fullUrl: "/media/full/abc123",
      imageId: "abc123",
      imageB64: "",
      previewOnly: false,
    });
    assert.deepEqual(spec, {
      href: "file:///tmp/image-generate-cat.png",
      fileName: "image-generate-cat.png",
      mimeType: "image/png",
      downloadURL: "image/png:image-generate-cat.png:file:///tmp/image-generate-cat.png",
    });
  } finally {
    restoreWindow();
  }
});

test("buildHistoryItemDragExport falls back to the saved file path when no media route exists", async () => {
  installWindow();
  try {
    const dragExport = await import(`../src/lib/dragExport.ts?drag-export-test=${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const spec = dragExport.buildHistoryItemDragExport({
      id: "result-22334455",
      mode: "generate",
      outputFormat: "png",
      savedPath: "/tmp/image-generate-only-path.png",
      fullUrl: "",
      imageId: "",
      imageB64: "",
      previewOnly: false,
    });
    assert.deepEqual(spec, {
      href: "file:///tmp/image-generate-only-path.png",
      fileName: "image-generate-only-path.png",
      mimeType: "image/png",
      downloadURL: "image/png:image-generate-only-path.png:file:///tmp/image-generate-only-path.png",
    });
  } finally {
    restoreWindow();
  }
});

test("buildHistoryItemDragExport falls back to the generated media route and suggested name", async () => {
  installWindow("http://wails.localhost/app/");
  try {
    const dragExport = await import(`../src/lib/dragExport.ts?drag-export-test=${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const spec = dragExport.buildHistoryItemDragExport({
      id: "abcdef123456",
      mode: "edit",
      outputFormat: "jpeg",
      savedPath: "",
      fullUrl: "",
      imageId: "feedbeef",
      imageB64: "",
      previewOnly: false,
    });
    assert.deepEqual(spec, {
      href: "http://wails.localhost/media/full/feedbeef",
      fileName: "image-edit-abcdef12.jpg",
      mimeType: "image/jpeg",
      downloadURL: "image/jpeg:image-edit-abcdef12.jpg:http://wails.localhost/media/full/feedbeef",
    });
  } finally {
    restoreWindow();
  }
});

test("buildHistoryItemDragExport rewrites wails asset URLs for drag export", async () => {
  installWindow("wails://wails/index.html");
  try {
    const dragExport = await import(`../src/lib/dragExport.ts?drag-export-test=${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const spec = dragExport.buildHistoryItemDragExport({
      id: "result-abcdef12",
      mode: "generate",
      outputFormat: "png",
      savedPath: "",
      fullUrl: "/media/full/ff00ff00",
      imageId: "ff00ff00",
      imageB64: "",
      previewOnly: false,
    });
    assert.deepEqual(spec, {
      href: "http://wails.localhost/media/full/ff00ff00",
      fileName: "image-generate-result-a.png",
      mimeType: "image/png",
      downloadURL: "image/png:image-generate-result-a.png:http://wails.localhost/media/full/ff00ff00",
    });
  } finally {
    restoreWindow();
  }
});

test("buildHistoryItemDragExport still prefers saved paths for persisted preview-only history items", async () => {
  installWindow("http://wails.localhost/app/");
  try {
    const dragExport = await import(`../src/lib/dragExport.ts?drag-export-test=${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const spec = dragExport.buildHistoryItemDragExport({
      id: "history-persisted-1",
      mode: "generate",
      outputFormat: "webp",
      savedPath: "/tmp/image-generate-history.webp",
      fullUrl: "/media/full/history-full-1",
      imageId: "history-full-1",
      imageB64: "",
      previewOnly: true,
    });
    assert.deepEqual(spec, {
      href: "file:///tmp/image-generate-history.webp",
      fileName: "image-generate-history.webp",
      mimeType: "image/webp",
      downloadURL: "image/webp:image-generate-history.webp:file:///tmp/image-generate-history.webp",
    });
  } finally {
    restoreWindow();
  }
});

test("writeImageFileDragData writes the expected drag payload formats", async () => {
  const dragExport = await import(`../src/lib/dragExport.ts?drag-export-test=${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const writes = [];
  dragExport.writeImageFileDragData({
    clearData() {
      writes.push(["clearData"]);
    },
    setData(format, value) {
      writes.push([format, value]);
    },
  }, {
    href: "http://wails.localhost/media/full/abc123",
    fileName: "image.png",
    mimeType: "image/png",
    downloadURL: "image/png:image.png:http://wails.localhost/media/full/abc123",
  });
  assert.deepEqual(writes, [
    ["clearData"],
    ["DownloadURL", "image/png:image.png:http://wails.localhost/media/full/abc123"],
    ["text/uri-list", "http://wails.localhost/media/full/abc123"],
    ["text/plain", "http://wails.localhost/media/full/abc123"],
  ]);
});

test("shouldUseNativeFileDrag routes persisted Windows and macOS files through the host", async () => {
  const dragExport = await import(`../src/lib/dragExport.ts?native-file-drag-test=${Date.now()}-${Math.random().toString(36).slice(2)}`);

  assert.equal(dragExport.shouldUseNativeFileDrag("windows", "C:\\Users\\me\\Pictures\\result.png"), true);
  assert.equal(dragExport.shouldUseNativeFileDrag("macos", "/Users/me/Pictures/result.png"), true);
  assert.equal(dragExport.shouldUseNativeFileDrag("linux", "/home/me/Pictures/result.png"), false);
  assert.equal(dragExport.shouldUseNativeFileDrag("windows", "  "), false);
  assert.equal(dragExport.shouldUseNativeFileDrag("windows", "memory://result.png"), false);
  assert.equal(dragExport.shouldUseNativeFileDrag("macos", "https://example.com/result.png"), false);
  assert.equal(dragExport.shouldUseNativeFileDrag("windows", "result.png"), false);
});

test("all persisted drag export surfaces use the shared native file drag route", async () => {
  const surfaces = [
    "../src/components/canvas/useImageDragOut.ts",
    "../src/components/common/SavePromptModal.tsx",
    "../src/components/history/HistoryPromptGroupModal.tsx",
    "../src/components/history/HistoryTile.tsx",
    "../src/components/panel/ResultDetailDrawer.tsx",
  ];

  for (const surface of surfaces) {
    const source = await readFile(new URL(surface, import.meta.url), "utf8");
    assert.match(
      source,
      /shouldUseNativeFileDrag\(targetPlatform,\s*[A-Za-z]+\.savedPath\)/,
      `${surface} must route persisted desktop files through the native drag helper`,
    );
  }

  // The canvas handle, the workbench copy button and result tiles drag through
  // the shared hook above instead of repeating the route.
  for (const surface of [
    "../src/components/canvas/DragExportHandle.tsx",
    "../src/platform/windows/workbench/WbCanvas.tsx",
    "../src/platform/windows/workbench/WbRunStage.tsx",
  ]) {
    const source = await readFile(new URL(surface, import.meta.url), "utf8");
    assert.match(source, /useImageDragOut\(/, `${surface} must drag through useImageDragOut`);
  }
});

test("internal history drag payload round-trips through dataTransfer", async () => {
  const dragExport = await import(`../src/lib/dragExport.ts?drag-export-test=${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const store = new Map();
  const dataTransfer = {
    setData(format, value) {
      store.set(format, value);
    },
    getData(format) {
      return store.get(format) ?? "";
    },
  };
  dragExport.writeInternalHistoryItemDragData(dataTransfer, {
    id: "history-1",
    imageId: "img-1",
    previewUrl: "/media/preview/img-1",
    fullUrl: "/media/full/img-1",
    previewOnly: true,
    prompt: "cat",
    mode: "edit",
    size: "1024x1024",
    quality: "medium",
    createdAt: 123,
    sourcePaths: ["/tmp/source.png", "/tmp/ref.png"],
    savedPath: "/tmp/cat.png",
  });
  assert.deepEqual(dragExport.readInternalHistoryItemDragData(dataTransfer), {
    id: "history-1",
    imageId: "img-1",
    previewUrl: "/media/preview/img-1",
    fullUrl: "/media/full/img-1",
    previewOnly: true,
    prompt: "cat",
    mode: "edit",
    size: "1024x1024",
    quality: "medium",
    createdAt: 123,
    sourcePaths: ["/tmp/source.png", "/tmp/ref.png"],
    savedPath: "/tmp/cat.png",
  });
});

test("browser file drag preserves both export formats and internal history metadata", async () => {
  const drag = await import("../src/lib/dragExport.ts");
  const data = new Map([["text/html", "browser default"]]);
  const transfer = {
    clearData() { data.clear(); },
    setData(format, value) { data.set(format, value); },
    getData(format) { return data.get(format) ?? ""; },
  };
  const item = { id: "browser-result", prompt: "cat", mode: "generate", size: "1024x1024", quality: "high", createdAt: 100, imageB64: "AAAA" };
  const spec = drag.buildHistoryItemDragExport(item);
  drag.writeHistoryItemFileDragData(transfer, item, spec);
  assert.equal(data.has("text/html"), false);
  assert.equal(data.get("DownloadURL"), spec.downloadURL);
  assert.equal(data.get("text/uri-list"), spec.href);
  assert.deepEqual(drag.readInternalHistoryItemDragData(transfer), item);
});
