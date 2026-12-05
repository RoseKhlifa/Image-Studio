// 把发布说明（GitHub Release 正文的 Markdown 子集）解析成结构化数据，由组件渲染。
// 只支持发布说明常用的写法：标题、段落、列表（含缩进的二级列表）、代码、
// 粗体 / 斜体、链接和裸链接。
// 不渲染 HTML，也不加载图片；链接只接受 http(s)，避免在应用里打开其他协议。

export type ReleaseNoteInline =
  | { kind: "text"; text: string }
  | { kind: "break" }
  | { kind: "code"; text: string }
  | { kind: "strong"; children: ReleaseNoteInline[] }
  | { kind: "em"; children: ReleaseNoteInline[] }
  | { kind: "link"; href: string; children: ReleaseNoteInline[] };

export type ReleaseNoteListItem = {
  inlines: ReleaseNoteInline[];
  // 缩进在这一项下面的子项。
  children: ReleaseNoteListItem[];
};

export type ReleaseNoteBlock =
  | { kind: "heading"; level: 1 | 2 | 3; inlines: ReleaseNoteInline[] }
  | { kind: "paragraph"; inlines: ReleaseNoteInline[] }
  | { kind: "list"; ordered: boolean; items: ReleaseNoteListItem[] }
  | { kind: "code"; text: string };

const HEADING = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const UNORDERED_ITEM = /^(\s*)[-*+]\s+(.*)$/;
const ORDERED_ITEM = /^(\s*)\d{1,9}[.)]\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s*(```|~~~)/;
const QUOTE = /^\s*>\s?(.*)$/;
// GitHub 提示块标记，例如 > [!NOTE]。
const ALERT_MARKER = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i;

type RawListItem = { lines: string[]; children: RawListItem[] };
type RawList = {
  ordered: boolean;
  items: RawListItem[];
  // 当前所在的各层缩进，最外层在最前面。
  levels: Array<{ indent: number; items: RawListItem[] }>;
  last: RawListItem | null;
};

function indentWidth(prefix: string): number {
  return prefix.replace(/\t/g, "    ").length;
}

function toListItem(raw: RawListItem): ReleaseNoteListItem {
  return { inlines: parseReleaseNoteInlines(raw.lines.join("\n").trim()), children: raw.children.map(toListItem) };
}

export function parseReleaseNotes(markdown: string): ReleaseNoteBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "").split("\n");
  const blocks: ReleaseNoteBlock[] = [];
  let paragraph: string[] = [];
  let list: RawList | null = null;

  const flushParagraph = () => {
    const text = paragraph.join("\n").trim();
    if (text) blocks.push({ kind: "paragraph", inlines: parseReleaseNoteInlines(text) });
    paragraph = [];
  };
  const flushList = () => {
    if (list && list.items.length > 0) {
      blocks.push({ kind: "list", ordered: list.ordered, items: list.items.map(toListItem) });
    }
    list = null;
  };
  const addListItem = (indent: number, ordered: boolean, text: string) => {
    let current = list as RawList | null;
    if (current) {
      // 退回到不比这一项更深的那一层。
      while (current.levels.length > 1 && indent < current.levels[current.levels.length - 1].indent) current.levels.pop();
      const top = current.levels[current.levels.length - 1];
      const parent = top.items[top.items.length - 1];
      if (indent >= top.indent + 2 && parent) {
        current.levels.push({ indent, items: parent.children });
      } else if (current.levels.length === 1 && current.ordered !== ordered) {
        // 最外层换了列表类型（- 和 1.），另起一个列表。
        flushList();
        current = null;
      }
    }
    if (!current) {
      const items: RawListItem[] = [];
      current = { ordered, items, levels: [{ indent, items }], last: null };
      list = current;
    }
    const item: RawListItem = { lines: [text], children: [] };
    current.levels[current.levels.length - 1].items.push(item);
    current.last = item;
  };

  for (let index = 0; index < lines.length; index += 1) {
    let line = lines[index];

    if (FENCE.test(line)) {
      flushParagraph();
      flushList();
      const fence = line.trim().slice(0, 3);
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith(fence)) {
        code.push(lines[index]);
        index += 1;
      }
      blocks.push({ kind: "code", text: code.join("\n") });
      continue;
    }

    const quote = QUOTE.exec(line);
    if (quote) {
      line = quote[1].replace(ALERT_MARKER, "");
      if (!line.trim()) continue;
    }

    if (!line.trim() || RULE.test(line)) {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const level = Math.min(heading[1].length, 3) as 1 | 2 | 3;
      const text = heading[2].trim();
      if (text) blocks.push({ kind: "heading", level, inlines: parseReleaseNoteInlines(text) });
      continue;
    }

    const unordered = UNORDERED_ITEM.exec(line);
    const ordered = unordered ? null : ORDERED_ITEM.exec(line);
    const item = unordered ?? ordered;
    if (item) {
      flushParagraph();
      addListItem(indentWidth(item[1]), !!ordered, item[2]);
      continue;
    }

    const open = list as RawList | null;
    if (open?.last) {
      // 列表项的续行。
      open.last.lines.push(line.trim());
      continue;
    }
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
  return blocks;
}

const INLINE_TOKEN = new RegExp(
  [
    /`([^`\n]+)`/.source, // 1: code
    /!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"\n]*")?\)/.source, // 2, 3: image
    /\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"\n]*")?\)/.source, // 4, 5: link
    /\*\*(?=\S)([^\n]+?)\*\*/.source, // 6: strong
    /__(?=\S)([^\n]+?)__/.source, // 7: strong
    /(?<![*\w])\*(?=[^\s*])([^*\n]+?)\*(?![*\w])/.source, // 8: em
    /(https?:\/\/[^\s<>()[\]{}"'`]+)/.source, // 9: bare URL
    /(\n)/.source, // 10: line break
  ].join("|"),
  "g",
);

export function parseReleaseNoteInlines(text: string): ReleaseNoteInline[] {
  const inlines: ReleaseNoteInline[] = [];
  const pushText = (value: string) => {
    if (!value) return;
    const last = inlines[inlines.length - 1];
    if (last?.kind === "text") last.text += value;
    else inlines.push({ kind: "text", text: value });
  };

  let cursor = 0;
  INLINE_TOKEN.lastIndex = 0;
  const matches = [...text.matchAll(INLINE_TOKEN)];
  for (const match of matches) {
    const start = match.index ?? 0;
    if (start < cursor) continue;
    pushText(text.slice(cursor, start));
    let consumed = match[0];
    if (match[1] !== undefined) {
      inlines.push({ kind: "code", text: match[1] });
    } else if (match[3] !== undefined) {
      // 不在更新说明里加载远程图片，只保留指向它的链接。
      const href = safeHref(match[3]);
      const label = match[2].trim() || "图片";
      if (href) inlines.push({ kind: "link", href, children: [{ kind: "text", text: label }] });
      else pushText(label);
    } else if (match[5] !== undefined) {
      const href = safeHref(match[5]);
      const children = withoutLinks(parseReleaseNoteInlines(match[4]));
      if (href) inlines.push({ kind: "link", href, children });
      else children.forEach((child) => (child.kind === "text" ? pushText(child.text) : inlines.push(child)));
    } else if (match[6] !== undefined || match[7] !== undefined) {
      inlines.push({ kind: "strong", children: parseReleaseNoteInlines(match[6] ?? match[7]) });
    } else if (match[8] !== undefined) {
      inlines.push({ kind: "em", children: parseReleaseNoteInlines(match[8]) });
    } else if (match[9] !== undefined) {
      const url = trimTrailingPunctuation(match[9]);
      consumed = url;
      inlines.push({ kind: "link", href: url, children: [{ kind: "text", text: url }] });
    } else {
      inlines.push({ kind: "break" });
    }
    cursor = start + consumed.length;
  }
  pushText(text.slice(cursor));
  return inlines;
}

// 链接文字里不能再嵌套链接。
function withoutLinks(inlines: ReleaseNoteInline[]): ReleaseNoteInline[] {
  return inlines.flatMap((inline): ReleaseNoteInline[] => {
    if (inline.kind === "link") return withoutLinks(inline.children);
    if (inline.kind === "strong" || inline.kind === "em") return [{ ...inline, children: withoutLinks(inline.children) }];
    return [inline];
  });
}

function safeHref(raw: string): string {
  const value = raw.trim().replace(/^<|>$/g, "");
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function trimTrailingPunctuation(url: string): string {
  return url.replace(/[.,;:!?。，；：！？、]+$/u, "");
}

// ---------- 中文 / English 拆成两份 ----------
//
// 发布说明是双语写的（见 docs/release.md）：标题写成「新功能 / What's new」，
// 同一节里先写中文段落或列表，再写英文的。更新弹窗按语言只显示一份：
// 含汉字的块算中文，只有拉丁字母的算英文，都没有的（代码、纯链接）两边都放。
// 某一节只有一种语言时，另一份也显示它，不会空着。
// 「下载」「源码与验证」两节只对发布页有用（应用内更新自己下载），弹窗里不显示。

export type ReleaseNoteLanguage = "zh" | "en";

export type ReleaseNotesView = {
  zh: ReleaseNoteBlock[];
  en: ReleaseNoteBlock[];
  // 有英文内容可切换；否则 en 和 zh 是同一份。
  bilingual: boolean;
};

type BlockLanguage = ReleaseNoteLanguage | "both";

const HAN = /\p{Script=Han}/u;
const LATIN = /[A-Za-z]/;
const RELEASE_PAGE_ONLY = /^(下载|downloads?|源码与验证|source and validation)$/i;

// 「新功能 / What's new」：斜杠左边有汉字，右边没有汉字但有字母。斜杠两边要有空格，
// 这样 a/b 这样的路径和网址不会被拆开。
export function splitBilingualText(text: string): { zh: string; en: string } | null {
  const parts = text.split(/\s+\/\s+/);
  for (let cut = 1; cut < parts.length; cut += 1) {
    const zh = parts.slice(0, cut).join(" / ").trim();
    const en = parts.slice(cut).join(" / ").trim();
    if (HAN.test(zh) && !HAN.test(en) && LATIN.test(en)) return { zh, en };
  }
  return null;
}

export function releaseNoteText(inlines: ReleaseNoteInline[]): string {
  return inlines.map((inline) => {
    if (inline.kind === "text" || inline.kind === "code") return inline.text;
    if (inline.kind === "break") return "\n";
    return releaseNoteText(inline.children);
  }).join("");
}

function itemText(item: ReleaseNoteListItem): string {
  return [releaseNoteText(item.inlines), ...item.children.map(itemText)].join("\n");
}

function textLanguage(text: string): BlockLanguage {
  if (HAN.test(text)) return "zh";
  if (LATIN.test(text)) return "en";
  return "both";
}

// 整个文本节点就是「中文 / English」时只留一边：用在标题和链接文字上。正文里的
// 斜杠不动，像「支持 PNG / JPEG」这样的句子拆开就错了。
function pickBilingual(inlines: ReleaseNoteInline[], lang: ReleaseNoteLanguage): ReleaseNoteInline[] {
  if (inlines.length !== 1 || inlines[0].kind !== "text") return inlines;
  const split = splitBilingualText(inlines[0].text);
  return split ? [{ kind: "text", text: split[lang] }] : inlines;
}

function localizeLinks(inlines: ReleaseNoteInline[], lang: ReleaseNoteLanguage): ReleaseNoteInline[] {
  return inlines.map((inline) => {
    if (inline.kind === "link") return { ...inline, children: pickBilingual(inline.children, lang) };
    if (inline.kind === "strong" || inline.kind === "em") return { ...inline, children: localizeLinks(inline.children, lang) };
    return inline;
  });
}

function localizeItem(item: ReleaseNoteListItem, lang: ReleaseNoteLanguage): ReleaseNoteListItem {
  return { inlines: localizeLinks(item.inlines, lang), children: item.children.map((child) => localizeItem(child, lang)) };
}

function localizeBlock(block: ReleaseNoteBlock, lang: ReleaseNoteLanguage): ReleaseNoteBlock {
  switch (block.kind) {
    case "heading":
      return { ...block, inlines: localizeLinks(pickBilingual(block.inlines, lang), lang) };
    case "paragraph":
      return { ...block, inlines: localizeLinks(block.inlines, lang) };
    case "list":
      return { ...block, items: block.items.map((item) => localizeItem(item, lang)) };
    case "code":
      return block;
  }
}

type TaggedBlock = { block: ReleaseNoteBlock; lang: BlockLanguage };

// 列表按项分语言：中文项和英文项没用空行隔开时也能拆成两个列表。
function tagContentBlock(block: ReleaseNoteBlock): TaggedBlock[] {
  if (block.kind === "code") return [{ block, lang: "both" }];
  if (block.kind !== "list") return [{ block, lang: textLanguage(releaseNoteText(block.inlines)) }];
  const zh: ReleaseNoteListItem[] = [];
  const en: ReleaseNoteListItem[] = [];
  let neutral = 0;
  for (const item of block.items) {
    const lang = textLanguage(itemText(item));
    if (lang === "both") neutral += 1;
    if (lang !== "en") zh.push(item);
    if (lang !== "zh") en.push(item);
  }
  if (neutral === block.items.length) return [{ block, lang: "both" }];
  // 只有中性项陪着的一种语言，整个列表就算那种语言。
  if (en.length === neutral) return [{ block, lang: "zh" }];
  if (zh.length === neutral) return [{ block, lang: "en" }];
  return [
    { block: { ...block, items: zh }, lang: "zh" },
    { block: { ...block, items: en }, lang: "en" },
  ];
}

type Section = { heading: ReleaseNoteBlock | null; headingLang: BlockLanguage; content: TaggedBlock[] };

function sectionsOf(blocks: ReleaseNoteBlock[]): Section[] {
  const sections: Section[] = [{ heading: null, headingLang: "both", content: [] }];
  for (const block of blocks) {
    if (block.kind === "heading") {
      const text = releaseNoteText(block.inlines);
      const headingLang = splitBilingualText(text) ? "both" : textLanguage(text);
      sections.push({ heading: block, headingLang, content: [] });
    } else {
      sections[sections.length - 1].content.push(...tagContentBlock(block));
    }
  }
  return sections;
}

function isReleasePageOnly(section: Section): boolean {
  if (!section.heading || section.heading.kind !== "heading") return false;
  const text = releaseNoteText(section.heading.inlines).trim();
  const split = splitBilingualText(text);
  return [text, split?.zh, split?.en].some((part) => !!part && RELEASE_PAGE_ONLY.test(part.trim()));
}

function sectionBlocks(section: Section, lang: ReleaseNoteLanguage): ReleaseNoteBlock[] {
  const other: ReleaseNoteLanguage = lang === "zh" ? "en" : "zh";
  const has = (wanted: BlockLanguage) => section.content.some((item) => item.lang === wanted);
  // 只有一种语言的标题，底下也只有这种语言（或中性）时，这一节只属于那种语言。
  const sectionLang = section.headingLang !== "both" && !has(section.headingLang === "zh" ? "en" : "zh")
    ? section.headingLang
    : "both";
  if (sectionLang !== "both" && sectionLang !== lang) return [];
  const pick: BlockLanguage = has(lang) || sectionLang === lang ? lang : other;
  const content = section.content.filter((item) => item.lang === pick || item.lang === "both").map((item) => item.block);
  if (content.length === 0 && !section.heading) return [];
  return [...(section.heading ? [section.heading] : []), ...content].map((block) => localizeBlock(block, lang));
}

export function buildReleaseNotesView(markdown: string): ReleaseNotesView {
  const sections = sectionsOf(parseReleaseNotes(markdown)).filter((section) => !isReleasePageOnly(section));
  // 只剩标题没有正文的节不显示。
  const visible = sections.filter((section) => section.content.length > 0);
  const zh = visible.flatMap((section) => sectionBlocks(section, "zh"));
  const bilingual = visible.some((section) =>
    section.content.some((item) => item.lang === "en") || (section.headingLang === "en" && section.content.length > 0));
  return { zh, en: bilingual ? visible.flatMap((section) => sectionBlocks(section, "en")) : zh, bilingual };
}

// 有子项的列表项通常写成「**标题**：」，子项另起一行时末尾的冒号就多余了。
export function trimTrailingColon(inlines: ReleaseNoteInline[]): ReleaseNoteInline[] {
  const last = inlines[inlines.length - 1];
  if (!last || last.kind !== "text") return inlines;
  const text = last.text.replace(/\s*[:：]\s*$/u, "");
  if (text === last.text) return inlines;
  return text ? [...inlines.slice(0, -1), { kind: "text", text }] : inlines.slice(0, -1);
}
