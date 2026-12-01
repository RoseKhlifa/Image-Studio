import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Windows alone uses a frontend caption with opaque composition", async () => {
  const mainGo = await readFile(new URL("../../main.go", import.meta.url), "utf8");
  const windowsBlock = mainGo.match(/if runtime.GOOS == "windows" \{([\s\S]*?)\n\t\}\n/)?.[1];
  assert.ok(windowsBlock);
  assert.match(windowsBlock, /appOptions\.Frameless = true/);
  assert.equal((mainGo.match(/Frameless:/g) ?? []).length, 0, "other platforms keep their existing frame");
  assert.match(windowsBlock, /BackdropType:\s+wailswindows\.None,/);
  assert.match(windowsBlock, /WindowIsTranslucent:\s+false,/);
  assert.match(windowsBlock, /WebviewIsTransparent:\s+false,/);
  assert.doesNotMatch(windowsBlock, /CustomTheme:|OnDomReady|WindowClassName:/);
});

test("caption text and background share the app theme and buttons opt out of dragging", async () => {
  const css = await readFile(new URL("../src/platform/windows/windows-titlebar.css", import.meta.url), "utf8");
  const theme = await readFile(new URL("../src/styles/fluent/_windows-theme.css", import.meta.url), "utf8");
  assert.match(css, /\.windows-titlebar\s*\{[^}]*color:\s*var\(--text\);[^}]*background:\s*var\(--window-titlebar-bg\);/);
  assert.match(theme, /html\[data-platform="windows"\]\[data-ui-family="fluent"\]\s*\{[^}]*--window-titlebar-bg:\s*#f3f3f3;/);
  assert.match(theme, /html\.dark\[data-platform="windows"\]\[data-ui-family="fluent"\]\s*\{[^}]*--window-titlebar-bg:\s*#202020;/);
  assert.match(css, /\.windows-titlebar-drag\s*\{[^}]*--wails-draggable:\s*drag;/);
  assert.match(css, /\.windows-titlebar-buttons button\s*\{[^}]*--wails-draggable:\s*no-drag;/);
});
