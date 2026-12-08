import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, ExternalLink, LoaderCircle, RotateCw, TriangleAlert } from "lucide-react";
import { Modal } from "./Modal";
import { ReleaseNotes, ReleaseNotesLanguageToggle, useReleaseNotesLanguage } from "./ReleaseNotes";
import { useReleaseHistory } from "./useReleaseHistory";
import { OpenExternalURL, canReadAppReleaseHistory } from "../../platform/runtime/host";
import { openExternalURLForPlatform } from "../../platform/android/bridge";
import { usePlatform } from "../../platform/context";
import { useStudioStore } from "../../state/studioStore";
import { formatReleaseDate } from "../../lib/appUpdate";
import { buildReleaseNotesView } from "../../lib/releaseNotes";
import { RELEASES_PAGE_URL, defaultOpenRelease, isInstalledRelease, releaseTitleSummary } from "../../lib/releaseHistory";
import { appVersion } from "../../lib/version";

// 版本历史（Linux 旧界面和 Android）：和工作台的版本历史窗口一样，每个正式版本一行，
// 点一下展开更新说明，装着的版本标「当前版本」并默认展开。
// 调用方只在打开时挂载它，所以每次打开都从默认展开的状态开始。
export function ReleaseHistoryModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const history = useReleaseHistory(open && canReadAppReleaseHistory());
  const releases = useMemo(() => history.history?.releases ?? [], [history.history]);
  const currentVersion = history.history?.currentVersion || appVersion;
  const views = useMemo(() => releases.map((release) => buildReleaseNotesView(release.body)), [releases]);
  const [notesLang, setNotesLang] = useReleaseNotesLanguage();
  // 用户点过的版本记在这里，没点过的按默认（只展开装着的那个）。
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const pushToast = useStudioStore((state) => state.pushToast);
  const { usesFluentUI, isAndroidPhone } = usePlatform();

  const defaultOpen = defaultOpenRelease(releases, currentVersion);
  const bilingual = views.some((view) => view.bilingual);
  const shownLang = bilingual ? notesLang : "zh";
  const radius = usesFluentUI ? "rounded-[8px]" : "rounded-[14px]";
  const openURL = (url: string) => {
    openExternalURLForPlatform(url, OpenExternalURL).catch(() => pushToast("无法打开链接", "error"));
  };

  let body: ReactNode;
  if (history.status === "ready" && releases.length > 0) {
    body = (
      // overflow-clip 而不是 hidden：hidden 会让展开那行的 sticky 失效。
      <ul className={`m-0 list-none overflow-clip border border-black/[0.06] bg-black/[0.02] p-0 dark:border-white/[0.08] dark:bg-white/[0.04] ${radius}`}>
        {releases.map((release, index) => {
          const expanded = toggled[release.version] ?? release.version === defaultOpen;
          const summary = releaseTitleSummary(release.title, release.version);
          const date = formatReleaseDate(release.publishedAt);
          const view = views[index];
          const lang = view.bilingual ? shownLang : "zh";
          return (
            <li key={release.version} className={index > 0 ? "border-t border-black/[0.06] dark:border-white/[0.08]" : ""}>
              {/* 展开的那行滚动时贴在顶上，看得出正在读哪个版本；背景要不透明。
                  负的 top 等于弹窗正文的上内边距（手机 16px、桌面 20px），贴住时紧挨着标题栏。 */}
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setToggled((previous) => ({ ...previous, [release.version]: !expanded }))}
                className={`group block w-full text-left ${expanded ? `sticky z-[1] ${isAndroidPhone ? "top-[-16px]" : "top-[-20px]"}` : ""}`}
              >
                <span
                  className={`flex min-h-[40px] items-center gap-2 px-3 py-2 text-[13px] text-zinc-600 dark:text-zinc-300 ${
                    expanded
                      ? "border-b border-black/[0.06] bg-white dark:border-white/[0.08] dark:bg-zinc-900"
                      : "group-hover:bg-black/[0.03] dark:group-hover:bg-white/[0.04]"
                  }`}
                >
                  <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform ${expanded ? "rotate-90" : ""}`} />
                  <span className="shrink-0 font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">v{release.version}</span>
                  {isInstalledRelease(release.version, currentVersion) && (
                    <span className="shrink-0 rounded-full bg-[var(--accent)]/10 px-1.5 text-[11px] font-medium leading-[18px] text-[var(--accent)]">
                      当前版本
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{(shownLang === "en" && summary.en) || summary.zh}</span>
                  {date && <span className="shrink-0 text-[11.5px] tabular-nums text-zinc-400 dark:text-zinc-500">{date}</span>}
                </span>
              </button>
              {expanded && (
                <div lang={lang === "zh" ? "zh-CN" : "en"} className="flex flex-col gap-3 px-4 pb-4 pt-3">
                  {view[lang].length > 0 ? (
                    <ReleaseNotes markdown={release.body} onOpenLink={openURL} lang={lang} />
                  ) : (
                    <p className="m-0 text-[13px] text-zinc-500 dark:text-zinc-400">这个版本没有附带更新说明。</p>
                  )}
                  <ExternalLinkText href={release.releaseURL || RELEASES_PAGE_URL} onOpen={openURL} className="self-start">
                    v{release.version} 的发布页
                  </ExternalLinkText>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    );
  } else if (history.status === "error") {
    body = (
      <div role="alert" className={`flex flex-col items-center gap-2 border border-black/[0.06] px-6 py-10 text-center dark:border-white/[0.08] ${radius}`}>
        <TriangleAlert className="h-5 w-5 text-red-500 dark:text-red-400" />
        <p className="m-0 text-[13px] font-medium text-zinc-900 dark:text-zinc-100">暂时读不到版本历史</p>
        <p className="m-0 max-w-[420px] text-[11.5px] leading-5 text-zinc-500 [overflow-wrap:anywhere] dark:text-zinc-400">{history.error}</p>
        <div className="mt-1.5 flex flex-wrap justify-center gap-2">
          <PillButton onClick={history.retry}>
            <RotateCw className="h-3.5 w-3.5" /> 重试
          </PillButton>
          <PillButton onClick={() => openURL(RELEASES_PAGE_URL)}>
            <ExternalLink className="h-3.5 w-3.5" /> 去 GitHub 查看
          </PillButton>
        </div>
      </div>
    );
  } else if (history.status === "idle") {
    // 宿主读不了版本历史（入口本来就不显示，这里只是兜底）。
    body = (
      <div className={`flex flex-col items-center gap-2 border border-black/[0.06] px-6 py-10 text-center dark:border-white/[0.08] ${radius}`}>
        <p className="m-0 text-[13px] text-zinc-600 dark:text-zinc-300">这个版本的应用读不到版本历史</p>
        <PillButton onClick={() => openURL(RELEASES_PAGE_URL)}>
          <ExternalLink className="h-3.5 w-3.5" /> 去 GitHub 查看
        </PillButton>
      </div>
    );
  } else {
    body = (
      <div className={`flex items-center justify-center gap-2 border border-black/[0.06] px-6 py-10 text-[13px] text-zinc-500 dark:border-white/[0.08] dark:text-zinc-400 ${radius}`}>
        <LoaderCircle className="h-4 w-4 animate-spin" /> 正在读取版本历史…
      </div>
    );
  }

  return (
    <Modal open={open} onClose={onClose} title="版本历史" width={540}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <span className="text-[12px] text-zinc-500 dark:text-zinc-400">
            {history.status === "ready" ? `${releases.length} 个版本 · ` : ""}当前 v{currentVersion}
          </span>
          <div className="flex items-center gap-3">
            {bilingual && <ReleaseNotesLanguageToggle value={shownLang} onChange={setNotesLang} />}
            <ExternalLinkText href={RELEASES_PAGE_URL} onOpen={openURL}>全部发布</ExternalLinkText>
          </div>
        </div>
        {body}
      </div>
    </Modal>
  );
}

function ExternalLinkText({
  href,
  onOpen,
  className = "",
  children,
}: {
  href: string;
  onOpen: (url: string) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onOpen(href);
      }}
      className={`inline-flex items-center gap-1 text-[12px] text-[var(--accent)] underline-offset-2 hover:underline ${className}`}
    >
      {children} <ExternalLink className="h-3 w-3" />
    </a>
  );
}

// 和更新窗口的次要按钮一个样子：背景和圆角交给平台按钮类，内边距和文字写在内层 span 上。
function PillButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  const { usesFluentUI } = usePlatform();
  return (
    <button
      type="button"
      onClick={onClick}
      className={`platform-action-btn inline-flex min-h-[32px] items-center justify-center ring-1 ring-inset ring-black/[0.1] dark:ring-white/[0.12] ${
        usesFluentUI ? "rounded-[8px]" : "rounded-full"
      }`}
    >
      <span className="inline-flex items-center gap-1.5 px-3.5 text-[12.5px] text-zinc-700 dark:text-zinc-200">{children}</span>
    </button>
  );
}
