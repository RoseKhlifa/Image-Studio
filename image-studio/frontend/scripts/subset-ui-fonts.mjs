// Rebuild the UI font files in src/assets/fonts from the upstream releases.
//
//   Noto Sans SC  https://github.com/google/fonts/tree/main/ofl/notosanssc  (NotoSansSC[wght].ttf)
//   Geist / Geist Mono  npm package "geist" (dist/fonts/geist-sans|geist-mono/*-Variable.woff2)
//
// The Chinese font keeps GB2312 level-1 hanzi, every Han character used in src/,
// CJK punctuation and full-width forms. Rarer characters fall back to the system
// font. All three fonts keep only the 400-600 weight range the UI uses.
//
// subset-font is not a project dependency. Install it next to the script or
// point SUBSET_FONT_HOME at a folder where it is installed:
//   npm i --no-save subset-font@2
//   node scripts/subset-ui-fonts.mjs --noto NotoSansSC[wght].ttf --geist Geist-Variable.woff2 --geist-mono GeistMono-Variable.woff2
import { createRequire } from "node:module";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(here, "../src");
const outDir = resolve(srcDir, "assets/fonts");
const requireFrom = process.env.SUBSET_FONT_HOME ? join(process.env.SUBSET_FONT_HOME, "package.json") : import.meta.url;
const subsetFont = createRequire(requireFrom)("subset-font");

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
for (const key of ["noto", "geist", "geist-mono"]) {
  if (!args.get(key)) throw new Error(`missing --${key} <font file>`);
}

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i)).join("");
const han = /\p{Script=Han}/u;

function chineseCharacters() {
  const chars = new Set();
  // GB2312 level 1: rows 0xB0-0xD7, cells 0xA1-0xFE.
  const gbk = new TextDecoder("gbk");
  for (let row = 0xb0; row <= 0xd7; row++) {
    for (let cell = 0xa1; cell <= 0xfe; cell++) {
      const ch = gbk.decode(Uint8Array.of(row, cell));
      if (han.test(ch)) chars.add(ch);
    }
  }
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(tsx?|css|html)$/.test(name)) {
        for (const ch of readFileSync(path, "utf8")) if (han.test(ch)) chars.add(ch);
      }
    }
  };
  walk(srcDir);
  const punctuation = range(0x3000, 0x303f) + range(0xff01, 0xff65) + range(0x2010, 0x2027) + range(0x2030, 0x203b) + "·×";
  return [...chars].join("") + punctuation;
}

// Latin, Latin-1, general punctuation, arrows and a few symbols used in labels.
const latin = range(0x20, 0x7e) + range(0xa0, 0xff) + range(0x2010, 0x2027) + range(0x2030, 0x203a)
  + range(0x2190, 0x2199) + "€™−⌘⇧⌥⌃↵⏎";

const jobs = [
  { input: args.get("noto"), text: chineseCharacters(), output: "noto-sans-sc-common.woff2" },
  { input: args.get("geist"), text: latin, output: "geist-latin.woff2" },
  { input: args.get("geist-mono"), text: latin, output: "geist-mono-latin.woff2" },
];

for (const job of jobs) {
  const data = await subsetFont(readFileSync(job.input), job.text, {
    targetFormat: "woff2",
    variationAxes: { wght: { min: 400, max: 600, default: 400 } },
    // Keep copyright, designer and license entries: the OFL asks for them to
    // travel with every copy of the font.
    preserveNameIds: [0, 7, 8, 9, 11, 12, 13, 14],
  });
  writeFileSync(join(outDir, job.output), data);
  console.log(`${job.output}: ${(data.length / 1024).toFixed(0)} KB`);
}
