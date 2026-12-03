import { Fragment, useMemo, type ReactNode } from "react";
import { parseReleaseNotes, type ReleaseNoteBlock, type ReleaseNoteInline } from "../../lib/releaseNotes";

// 渲染发布说明。只输出解析出的安全子集：不渲染 HTML，不加载图片，
// 链接交给 onOpenLink 在系统浏览器里打开。
export function ReleaseNotes({
  markdown,
  onOpenLink,
  className = "",
}: {
  markdown: string;
  onOpenLink: (href: string) => void;
  className?: string;
}) {
  const blocks = useMemo(() => parseReleaseNotes(markdown), [markdown]);
  if (blocks.length === 0) return null;
  return (
    <div className={`flex flex-col gap-2 text-[13px] leading-6 text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-200 ${className}`}>
      {blocks.map((block, index) => renderBlock(block, index, onOpenLink))}
    </div>
  );
}

const HEADING_CLASS_NAMES = {
  1: "text-[14px] text-zinc-900 dark:text-zinc-100",
  2: "text-[13px] text-zinc-900 dark:text-zinc-100",
  3: "text-[12.5px] text-zinc-800 dark:text-zinc-200",
} as const;

function renderBlock(block: ReleaseNoteBlock, key: number, onOpenLink: (href: string) => void): ReactNode {
  switch (block.kind) {
    case "heading": {
      // 弹窗标题是 h3，发布说明里的标题从 h4 开始。
      const Heading = block.level === 1 ? "h4" : block.level === 2 ? "h5" : "h6";
      return (
        <Heading key={key} className={`m-0 font-semibold [&:not(:first-child)]:mt-1 ${HEADING_CLASS_NAMES[block.level]}`}>
          {renderInlines(block.inlines, onOpenLink)}
        </Heading>
      );
    }
    case "paragraph":
      return <p key={key} className="m-0">{renderInlines(block.inlines, onOpenLink)}</p>;
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List key={key} className={`m-0 flex flex-col gap-1 pl-5 marker:text-zinc-400 ${block.ordered ? "list-decimal" : "list-disc"}`}>
          {block.items.map((item, index) => (
            <li key={index}>{renderInlines(item, onOpenLink)}</li>
          ))}
        </List>
      );
    }
    case "code":
      return (
        <pre key={key} className="m-0 overflow-x-auto whitespace-pre rounded-[8px] bg-black/[0.04] px-3 py-2 font-mono text-[12px] leading-5 dark:bg-white/[0.06]">
          <code>{block.text}</code>
        </pre>
      );
  }
}

function renderInlines(inlines: ReleaseNoteInline[], onOpenLink: (href: string) => void): ReactNode[] {
  return inlines.map((inline, index) => {
    switch (inline.kind) {
      case "text":
        return <Fragment key={index}>{inline.text}</Fragment>;
      case "break":
        return <br key={index} />;
      case "code":
        return (
          <code key={index} className="rounded-[4px] bg-black/[0.05] px-1 py-px font-mono text-[0.92em] dark:bg-white/[0.08]">
            {inline.text}
          </code>
        );
      case "strong":
        return (
          <strong key={index} className="font-semibold text-zinc-900 dark:text-zinc-100">
            {renderInlines(inline.children, onOpenLink)}
          </strong>
        );
      case "em":
        return <em key={index}>{renderInlines(inline.children, onOpenLink)}</em>;
      case "link":
        return (
          <a
            key={index}
            href={inline.href}
            title={inline.href}
            onClick={(event) => {
              event.preventDefault();
              onOpenLink(inline.href);
            }}
            className="text-[var(--accent)] underline-offset-2 hover:underline"
          >
            {renderInlines(inline.children, onOpenLink)}
          </a>
        );
    }
  });
}
