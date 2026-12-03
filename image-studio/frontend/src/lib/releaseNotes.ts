// 把发布说明（GitHub Release 正文的 Markdown 子集）解析成结构化数据，由组件渲染。
// 只支持发布说明常用的写法：标题、段落、列表、代码、粗体 / 斜体、链接和裸链接。
// 不渲染 HTML，也不加载图片；链接只接受 http(s)，避免在应用里打开其他协议。

export type ReleaseNoteInline =
  | { kind: "text"; text: string }
  | { kind: "break" }
  | { kind: "code"; text: string }
  | { kind: "strong"; children: ReleaseNoteInline[] }
  | { kind: "em"; children: ReleaseNoteInline[] }
  | { kind: "link"; href: string; children: ReleaseNoteInline[] };

export type ReleaseNoteBlock =
  | { kind: "heading"; level: 1 | 2 | 3; inlines: ReleaseNoteInline[] }
  | { kind: "paragraph"; inlines: ReleaseNoteInline[] }
  | { kind: "list"; ordered: boolean; items: ReleaseNoteInline[][] }
  | { kind: "code"; text: string };

const HEADING = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const UNORDERED_ITEM = /^\s*[-*+]\s+(.*)$/;
const ORDERED_ITEM = /^\s*\d{1,9}[.)]\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s*(```|~~~)/;
const QUOTE = /^\s*>\s?(.*)$/;
// GitHub 提示块标记，例如 > [!NOTE]。
const ALERT_MARKER = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i;

export function parseReleaseNotes(markdown: string): ReleaseNoteBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "").split("\n");
  const blocks: ReleaseNoteBlock[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[][] } | null = null;

  const flushParagraph = () => {
    const text = paragraph.join("\n").trim();
    if (text) blocks.push({ kind: "paragraph", inlines: parseReleaseNoteInlines(text) });
    paragraph = [];
  };
  const flushList = () => {
    if (list && list.items.length > 0) {
      blocks.push({
        kind: "list",
        ordered: list.ordered,
        items: list.items.map((item) => parseReleaseNoteInlines(item.join("\n").trim())),
      });
    }
    list = null;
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
    if (unordered || ordered) {
      flushParagraph();
      const isOrdered = !!ordered;
      if (!list || list.ordered !== isOrdered) {
        flushList();
        list = { ordered: isOrdered, items: [] };
      }
      list.items.push([(unordered ?? ordered)![1]]);
      continue;
    }

    if (list) {
      // 列表项的续行。
      list.items[list.items.length - 1].push(line.trim());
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
