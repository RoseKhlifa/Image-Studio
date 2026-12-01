import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

function extractCssToken(source, selector, tokenName) {
  const pattern = new RegExp(`${selector}\\s*\\{[\\s\\S]*?${tokenName}:\\s*(#[0-9a-fA-F]{6})`, "m");
  const match = source.match(pattern);
  assert.ok(match, `missing ${tokenName} in selector ${selector}`);
  return match[1].toLowerCase();
}

function goRGB(source, fieldName) {
  const match = source.match(new RegExp(`${fieldName}:\\s+wailswindows\\.RGB\\((\\d+),\\s*(\\d+),\\s*(\\d+)\\)`));
  assert.ok(match, `missing ${fieldName} in main.go`);
  return `#${match.slice(1, 4).map((value) => Number(value).toString(16).padStart(2, "0")).join("")}`;
}

test("windows Fluent titlebar tokens remain the content-side theme contract", async () => {
  const css = await readFile(new URL("../src/styles/fluent/_windows-theme.css", import.meta.url), "utf8");
  const mainGo = await readFile(new URL("../../main.go", import.meta.url), "utf8");
  const windowsOptions = mainGo.match(/appOptions\.Windows = &wailswindows\.Options\{([\s\S]*?)\n\t\t\}/)?.[1];
  assert.ok(windowsOptions, "missing Windows app options");
  assert.match(windowsOptions, /Theme:\s+wailswindows\.SystemDefault,/);
  assert.equal(extractCssToken(
    css,
    String.raw`html\[data-platform="windows"\]\[data-ui-family="fluent"\]`,
    "--window-titlebar-bg",
  ), goRGB(mainGo, "LightModeTitleBar"));
  assert.equal(extractCssToken(
    css,
    String.raw`html\.dark\[data-platform="windows"\]\[data-ui-family="fluent"\]`,
    "--window-titlebar-bg",
  ), goRGB(mainGo, "DarkModeTitleBar"));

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

test("windows applies explicit light and dark caption colors to an opaque native titlebar", async () => {
  const mainGo = await readFile(new URL("../../main.go", import.meta.url), "utf8");
  const windowsOptions = mainGo.match(/appOptions\.Windows = &wailswindows\.Options\{([\s\S]*?)\n\t\t\}/)?.[1];
  assert.ok(windowsOptions, "missing Windows app options");
  assert.match(windowsOptions, /Theme:\s+wailswindows\.SystemDefault,/);
  assert.match(windowsOptions, /BackdropType:\s+wailswindows\.None,/);
  assert.match(windowsOptions, /WebviewIsTransparent:\s+false,/);
  assert.match(windowsOptions, /WindowIsTranslucent:\s+false,/);
  assert.match(windowsOptions, /CustomTheme:\s*&wailswindows\.ThemeSettings\{/);
  assert.match(windowsOptions, /LightModeTitleText:\s+wailswindows\.RGB\(31, 31, 31\),/);
  assert.match(windowsOptions, /LightModeTitleTextInactive:\s+wailswindows\.RGB\(96, 96, 96\),/);
  assert.match(windowsOptions, /DarkModeTitleText:\s+wailswindows\.RGB\(245, 245, 245\),/);
  assert.match(windowsOptions, /DarkModeTitleTextInactive:\s+wailswindows\.RGB\(200, 200, 200\),/);
  assert.doesNotMatch(windowsOptions, /WindowClassName:/);
  assert.doesNotMatch(mainGo, /OnDomReady/);
});

test("windows appearance changes keep the native Wails titlebar in sync", async () => {
  const themeSource = await readFile(new URL("../src/state/studioStore.shared.ts", import.meta.url), "utf8");

  assert.match(themeSource, /if \(theme === "system"\) WindowSetSystemDefaultTheme\(\);/);
  assert.match(themeSource, /else if \(theme === "dark"\) WindowSetDarkTheme\(\);/);
  assert.match(themeSource, /else WindowSetLightTheme\(\);/);
});
