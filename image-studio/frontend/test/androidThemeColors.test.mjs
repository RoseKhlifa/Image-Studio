import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function load() {
  const result = await build({
    entryPoints: ["src/platform/android/ui/themeColors.ts"],
    bundle: true, write: false, format: "esm", platform: "node",
  });
  return import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].text).toString("base64"));
}

const DARK_SURFACE = "#16161c";

test("every preset keeps button text readable in light and dark mode", async () => {
  const m = await load();
  assert.equal(m.THEME_COLORS[0].id, "ink");
  for (const t of m.THEME_COLORS) {
    assert.ok(m.contrast(t.light.color, t.light.on) >= 4.5, `${t.name} light ${m.contrast(t.light.color, t.light.on)}`);
    assert.ok(m.contrast(t.dark.color, t.dark.on) >= 4.5, `${t.name} dark ${m.contrast(t.dark.color, t.dark.on)}`);
    assert.ok(m.contrast(t.dark.color, DARK_SURFACE) >= 3, `${t.name} dark on surface`);
  }
});

test("a bright custom color is adjusted until text on it is readable", async () => {
  const m = await load();
  for (const hex of ["#ffd400", "#ff2a6d", "#00c2ff", "#ffffff", "#000000"]) {
    const t = m.customTheme(hex);
    assert.equal(t.id, "custom");
    assert.ok(m.contrast(t.light.color, "#ffffff") >= 4.5, `${hex} light ${t.light.color}`);
    assert.ok(m.contrast(t.dark.color, DARK_SURFACE) >= 4.5, `${hex} dark ${t.dark.color}`);
  }
});

test("stored values fall back to ink when missing or broken", async () => {
  const m = await load();
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
  };
  assert.deepEqual(m.readThemeColor(), { id: "ink" });
  store.set("gptcodex.android.themeColor", "{broken");
  assert.deepEqual(m.readThemeColor(), { id: "ink" });
  store.set("gptcodex.android.themeColor", JSON.stringify({ id: "neon" }));
  assert.deepEqual(m.readThemeColor(), { id: "ink" });
  store.set("gptcodex.android.themeColor", JSON.stringify({ id: "custom", custom: "nothex" }));
  assert.deepEqual(m.readThemeColor(), { id: "ink" });
  m.writeThemeColor({ id: "pine" });
  assert.deepEqual(m.readThemeColor(), { id: "pine" });
  m.writeThemeColor({ id: "custom", custom: "#ff2a6d" });
  assert.equal(m.resolveThemeColor(m.readThemeColor()).id, "custom");
  delete globalThis.localStorage;
});

test("applying a theme writes the four tone variables and clearing removes them", async () => {
  const m = await load();
  const props = new Map();
  const el = { style: { setProperty: (k, v) => props.set(k, v), removeProperty: k => props.delete(k) } };
  m.applyThemeColor(m.THEME_COLORS[1], el, false);
  assert.equal(props.get("--isc-t"), m.THEME_COLORS[1].light.color);
  m.applyThemeColor(m.THEME_COLORS[1], el, true);
  assert.equal(props.get("--isc-t"), m.THEME_COLORS[1].dark.color);
  assert.equal(props.size, 4);
  m.clearThemeColor(el);
  assert.equal(props.size, 0);
});
