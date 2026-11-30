import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

function extractCssToken(source, selector, tokenName) {
  const pattern = new RegExp(`${selector}\\s*\\{[\\s\\S]*?${tokenName}:\\s*(#[0-9a-fA-F]{6})`, "m");
  const match = source.match(pattern);
  assert.ok(match, `missing ${tokenName} in selector ${selector}`);
  return match[1].toLowerCase();
}

test("windows Fluent titlebar tokens remain the content-side theme contract", async () => {
  const css = await readFile(new URL("../src/styles/fluent/_windows-theme.css", import.meta.url), "utf8");
  const mainGo = await readFile(new URL("../../main.go", import.meta.url), "utf8");
  const windowsOptions = mainGo.match(/appOptions\.Windows = &wailswindows\.Options\{([\s\S]*?)\n\t\t\}/)?.[1];
  assert.ok(windowsOptions, "missing Windows app options");
  assert.match(windowsOptions, /Theme:\s+wailswindows\.SystemDefault,/);
  assert.doesNotMatch(windowsOptions, /CustomTheme:/);

  const lightCss = extractCssToken(
    css,
    String.raw`html\[data-platform="windows"\]\[data-ui-family="fluent"\]`,
    "--window-titlebar-bg",
  );
  const darkCss = extractCssToken(
    css,
    String.raw`html\.dark\[data-platform="windows"\]\[data-ui-family="fluent"\]`,
    "--window-titlebar-bg",
  );

  assert.equal(lightCss, "#f3f3f3");
  assert.equal(darkCss, "#202020");
  assert.match(css, /\.app-header\s*\{[\s\S]*?background:\s*var\(--window-titlebar-bg\);/m);
  assert.match(css, /\.workspace-bar\s*\{[\s\S]*?background:\s*var\(--window-titlebar-bg\);/m);
});

test("windows applies Mica after creating an opaque redirected window", async () => {
  const mainGo = await readFile(new URL("../../main.go", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/styles/fluent/_windows-theme.css", import.meta.url), "utf8");
  const micaWindows = await readFile(new URL("../../mica_windows.go", import.meta.url), "utf8");
  const windowsOptions = mainGo.match(/appOptions\.Windows = &wailswindows\.Options\{([\s\S]*?)\n\t\t\}/)?.[1];
  assert.ok(windowsOptions, "missing Windows app options");
  assert.match(windowsOptions, /BackdropType:\s+wailswindows\.None,/);
  assert.match(windowsOptions, /WebviewIsTransparent:\s+false,/);
  assert.match(windowsOptions, /WindowIsTranslucent:\s+false,/);
  assert.match(windowsOptions, /WindowClassName:\s+"ImageStudioWindow",/);
  assert.doesNotMatch(windowsOptions, /CustomTheme:/);
  assert.match(mainGo, /appOptions\.OnDomReady\s*=\s*func\(context\.Context\)\s*\{\s*applyWindowsMica\(\)\s*\}/);
  assert.match(micaWindows, /dwmwaSystemBackdropType\s*=\s*38/);
  assert.match(micaWindows, /procFindWindowW\s*=\s*user32\.NewProc\("FindWindowW"\)/);
  assert.match(micaWindows, /procDwmSetWindowAttr\.Call\(/);
  assert.match(micaWindows, /swpFrameChanged/);
  assert.match(css, /body\s*\{[\s\S]*?background-color:\s*var\(--bg\);/m);
});

test("windows appearance changes keep the native Wails titlebar in sync", async () => {
  const themeSource = await readFile(new URL("../src/state/studioStore.shared.ts", import.meta.url), "utf8");

  assert.match(themeSource, /if \(theme === "system"\) WindowSetSystemDefaultTheme\(\);/);
  assert.match(themeSource, /else if \(theme === "dark"\) WindowSetDarkTheme\(\);/);
  assert.match(themeSource, /else WindowSetLightTheme\(\);/);
});
