import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

function extractCssToken(source, selector, tokenName) {
  const pattern = new RegExp(`${selector}\\s*\\{[\\s\\S]*?${tokenName}:\\s*(#[0-9a-fA-F]{6})`, "m");
  const match = source.match(pattern);
  assert.ok(match, `missing ${tokenName} in selector ${selector}`);
  return match[1].toLowerCase();
}

test("windows uses native caption colors with Fluent content titlebar tokens", async () => {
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

test("windows appearance changes keep the native Wails titlebar in sync", async () => {
  const themeSource = await readFile(new URL("../src/state/studioStore.shared.ts", import.meta.url), "utf8");

  assert.match(themeSource, /if \(theme === "system"\) WindowSetSystemDefaultTheme\(\);/);
  assert.match(themeSource, /else if \(theme === "dark"\) WindowSetDarkTheme\(\);/);
  assert.match(themeSource, /else WindowSetLightTheme\(\);/);
});
