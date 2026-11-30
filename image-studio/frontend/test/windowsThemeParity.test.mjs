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

test("windows keeps Wails Mica and clears only the no-redirection style after creation", async () => {
  const mainGo = await readFile(new URL("../../main.go", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/styles/fluent/_windows-theme.css", import.meta.url), "utf8");
  const captionRedirection = await readFile(new URL("../../caption_redirection_windows.go", import.meta.url), "utf8");
  const windowsOptions = mainGo.match(/appOptions\.Windows = &wailswindows\.Options\{([\s\S]*?)\n\t\t\}/)?.[1];
  assert.ok(windowsOptions, "missing Windows app options");
  assert.match(windowsOptions, /BackdropType:\s+wailswindows\.Mica,/);
  assert.match(windowsOptions, /WebviewIsTransparent:\s+false,/);
  assert.match(windowsOptions, /WindowIsTranslucent:\s+true,/);
  assert.match(windowsOptions, /WindowClassName:\s+"ImageStudioWindow",/);
  assert.match(windowsOptions, /CustomTheme:\s*&wailswindows\.ThemeSettings\{/);
  assert.match(mainGo, /appOptions\.OnDomReady\s*=\s*func\(context\.Context\)\s*\{\s*restoreWindowsCaptionRedirection\(\)\s*\}/);
  assert.match(captionRedirection, /windowExNoRedirectionBitmap\s+=\s+0x00200000/);
  assert.match(captionRedirection, /style&\^windowExNoRedirectionBitmap/);
  assert.match(captionRedirection, /procSetWindowLongPtrW\.Call\(/);
  assert.match(captionRedirection, /swpFrameChanged/);
  assert.match(css, /body\s*\{[\s\S]*?background-color:\s*var\(--bg\);/m);
});

test("windows appearance changes keep the native Wails titlebar in sync", async () => {
  const themeSource = await readFile(new URL("../src/state/studioStore.shared.ts", import.meta.url), "utf8");

  assert.match(themeSource, /if \(theme === "system"\) WindowSetSystemDefaultTheme\(\);/);
  assert.match(themeSource, /else if \(theme === "dark"\) WindowSetDarkTheme\(\);/);
  assert.match(themeSource, /else WindowSetLightTheme\(\);/);
});
