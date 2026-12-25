import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  buildReleaseNotesView,
  trimTrailingColon,
  type ReleaseNoteBlock,
  type ReleaseNoteInline,
  type ReleaseNoteLanguage,
  type ReleaseNoteListItem,
} from "../../lib/releaseNotes";

// 渲染发布说明。只输出解析出的安全子集：不渲染 HTML，不加载图片，
// 链接交给 onOpenLink 在系统浏览器里打开。双语说明按 lang 只显示一种语言。
export function ReleaseNotes({
  markdown,
  onOpenLink,
  lang = "zh",
  className = "",
}: {
  markdown: string;
  onOpenLink: (href: string) => void;
  lang?: ReleaseNoteLanguage;
  className?: string;
}) {
  const view = useMemo(() => buildReleaseNotesView(markdown), [markdown]);
  const blocks = view[lang];
  if (blocks.length === 0) return null;
  return (
    <div className={`flex flex-col gap-2 text-[13px] leading-6 text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-200 ${className}`}>
      {blocks.map((block, index) => renderBlock(block, index, onOpenLink))}
    </div>
  );
}

const LANGUAGE_STORAGE_KEY = "image-studio.releaseNotesLang";

// 更新说明看中文还是英文，记在本机，两个平台的更新弹窗共用。
export function useReleaseNotesLanguage(): [ReleaseNoteLanguage, (next: ReleaseNoteLanguage) => void] {
  const [lang, setLang] = useState<ReleaseNoteLanguage>(() => {
    try {
      return window.localStorage.getItem(LANGUAGE_STORAGE_KEY) === "en" ? "en" : "zh";
    } catch {
      return "zh";
    }
  });
  const update = (next: ReleaseNoteLanguage) => {
    setLang(next);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // 存不了就只在这次打开里生效。
    }
  };
  return [lang, update];
}

export const RELEASE_NOTE_LANGUAGE_OPTIONS: Array<{ value: ReleaseNoteLanguage; label: string }> = [
  { value: "zh", label: "中文" },
  { value: "en", label: "English" },
];

// 旧界面和 Android 的中文 / English 切换，更新窗口和版本历史窗口共用。
// 全局样式会重置按钮的内边距和背景，所以这些写在内层 span 上。
export function ReleaseNotesLanguageToggle({
  value,
  onChange,
}: {
  value: ReleaseNoteLanguage;
  onChange: (next: ReleaseNoteLanguage) => void;
}) {
  return (
    <div role="group" aria-label="更新内容的语言" className="flex items-center gap-0.5 rounded-full bg-black/[0.05] p-0.5 dark:bg-white/[0.08]">
      {RELEASE_NOTE_LANGUAGE_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          // A compact switch, not a touch-height button: platform rules that
          // give dialog buttons a 44px minimum must not stretch it.
          className="focus-ring !min-h-0 !min-w-0 rounded-full"
        >
          <span
            className={`block rounded-full px-2.5 py-0.5 text-[11.5px] ${
              value === option.value
                ? "bg-[var(--surface)] font-medium text-zinc-900 shadow-sm dark:text-zinc-100"
                : "text-zinc-500 dark:text-zinc-400"
            }`}
          >
            {option.label}
          </span>
        </button>
      ))}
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
          {renderReleaseNoteInlines(block.inlines, onOpenLink)}
        </Heading>
      );
    }
    case "paragraph":
      return <p key={key} className="m-0">{renderReleaseNoteInlines(block.inlines, onOpenLink)}</p>;
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List key={key} className={`m-0 flex flex-col gap-1 pl-5 marker:text-zinc-400 ${block.ordered ? "list-decimal" : "list-disc"}`}>
          {block.items.map((item, index) => renderListItem(item, index, onOpenLink))}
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

function renderListItem(item: ReleaseNoteListItem, key: number, onOpenLink: (href: string) => void): ReactNode {
  if (item.children.length === 0) return <li key={key}>{renderReleaseNoteInlines(item.inlines, onOpenLink)}</li>;
  return (
    <li key={key}>
      {renderReleaseNoteInlines(trimTrailingColon(item.inlines), onOpenLink)}
      <ul className="m-0 mt-1 flex list-[circle] flex-col gap-1 pl-4 marker:text-zinc-400">
        {item.children.map((child, index) => renderListItem(child, index, onOpenLink))}
      </ul>
    </li>
  );
}

export function renderReleaseNoteInlines(inlines: ReleaseNoteInline[], onOpenLink: (href: string) => void): ReactNode[] {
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
            {renderReleaseNoteInlines(inline.children, onOpenLink)}
          </strong>
        );
      case "em":
        return <em key={index}>{renderReleaseNoteInlines(inline.children, onOpenLink)}</em>;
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
            {renderReleaseNoteInlines(inline.children, onOpenLink)}
          </a>
        );
    }
  });
}
