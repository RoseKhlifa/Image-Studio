import { useMemo, type ReactNode } from "react";
import { CircleCheck, Download, ExternalLink, LoaderCircle, RotateCw, TriangleAlert } from "lucide-react";
import { Modal } from "./Modal";
import { RELEASE_NOTE_LANGUAGE_OPTIONS, ReleaseNotes, useReleaseNotesLanguage } from "./ReleaseNotes";
import { useReleaseHistory } from "./useReleaseHistory";
import { OpenExternalURL, canReadAppReleaseHistory } from "../../platform/runtime/host";
import { useStudioStore } from "../../state/studioStore";
import { usePlatform } from "../../platform/context";
import { openExternalURLForPlatform } from "../../platform/android/bridge";
import { scheduleCompatibilityExport } from "../../lib/compatState";
import {
  IDLE_APP_UPDATE_STATUS,
  appUpdateProgressPercent,
  formatReleaseDate,
  formatUpdateSize,
} from "../../lib/appUpdate";
import { buildReleaseNotesView, type ReleaseNoteLanguage } from "../../lib/releaseNotes";
import { updateNotesEntries } from "../../lib/releaseHistory";
import type { AppUpdateInfo, AppUpdateStatus } from "../../types/domain";

export function AppUpdateModal() {
  const update = useStudioStore((state) => state.appUpdate);
  const open = useStudioStore((state) => state.appUpdateModalOpen);
  const status = useStudioStore((state) => state.appUpdateStatus);
  const dismiss = useStudioStore((state) => state.dismissAppUpdateModal);
  const ignore = useStudioStore((state) => state.ignoreAppUpdate);
  const startUpdate = useStudioStore((state) => state.startAppUpdate);
  const cancelUpdate = useStudioStore((state) => state.cancelAppUpdate);
  const installUpdate = useStudioStore((state) => state.installAppUpdate);
  // 点了更新 / 安装以后先确认一次最新版本，确认期间主按钮转圈。
  const preparing = useStudioStore((state) => state.appUpdatePreparing);
  const pushToast = useStudioStore((state) => state.pushToast);
  const { usesFluentUI } = usePlatform();
  // 双语的更新说明一次只显示一种语言，选过的语言记在本机。
  // 这个组件关着窗口时也挂着，只在窗口打开时才读版本历史。
  const history = useReleaseHistory(open && update !== null && canReadAppReleaseHistory());
  // 跨了好几个版本时，把装上的版本之后的每个版本的说明都列出来，新的在前。
  const entries = useMemo(
    () =>
      update
        ? updateNotesEntries(
            { version: update.latestVersion, publishedAt: update.publishedAt ?? "", body: update.body ?? "", releaseURL: update.releaseURL },
            update.currentVersion,
            history.history?.releases ?? null,
          )
        : [],
    [update, history.history],
  );
  const views = useMemo(() => entries.map((entry) => buildReleaseNotesView(entry.body)), [entries]);
  const [notesLang, setNotesLang] = useReleaseNotesLanguage();

  if (!open || !update) return null;

  // 进度只属于对应的版本；其他版本留下的状态按空闲处理。
  const progress = update.canInstall && status.version === update.latestVersion ? status : IDLE_APP_UPDATE_STATUS;
  const phase = progress.phase;
  // Android 交给系统安装界面，应用不会自己重启。
  const android = update.installKind === "android";

  const openURL = (url: string) => {
    openExternalURLForPlatform(url, OpenExternalURL).catch(() => pushToast("无法打开链接", "error"));
  };
  const skipVersion = () => {
    ignore(update.releaseTag);
    scheduleCompatibilityExport(useStudioStore.getState());
    pushToast(`已跳过 v${update.latestVersion}，有更新的版本时会再提醒`, "success");
  };

  const releaseDate = formatReleaseDate(update.publishedAt);
  const packageSize = formatUpdateSize(update.downloadSize);
  const details = [releaseDate && `发布于 ${releaseDate}`, packageSize && `安装包 ${packageSize}`].filter(Boolean).join(" · ");
  const bilingual = views.some((view) => view.bilingual);
  const shownLang = bilingual ? notesLang : "zh";
  const confirming = (
    <>
      <LoaderCircle className="h-4 w-4 animate-spin" /> 正在确认最新版本…
    </>
  );

  // 安装中不再提供按钮，进度区已经说明应用即将关闭。
  let actions: ReactNode = null;
  if (!update.canInstall) {
    actions = (
      <>
        <DialogButton onClick={dismiss}>取消</DialogButton>
        {!update.required && <DialogButton onClick={skipVersion}>跳过此版本</DialogButton>}
        <DialogButton primary onClick={() => openURL(update.releaseURL)}>
          <ExternalLink className="h-4 w-4" /> 前往下载
        </DialogButton>
      </>
    );
  } else if (phase === "downloading") {
    actions = (
      <>
        <DialogButton onClick={() => void cancelUpdate()}>取消下载</DialogButton>
        <DialogButton primary onClick={dismiss}>后台下载</DialogButton>
      </>
    );
  } else if (phase === "ready") {
    actions = (
      <>
        <DialogButton onClick={dismiss}>稍后</DialogButton>
        <DialogButton primary disabled={preparing} onClick={() => void installUpdate()}>
          {preparing ? confirming : (
            <>
              {progress.error ? <RotateCw className="h-4 w-4" /> : <CircleCheck className="h-4 w-4" />}
              {progress.error ? "重试安装" : android ? "立即安装" : "立即安装并重启"}
            </>
          )}
        </DialogButton>
      </>
    );
  } else if (phase === "error") {
    actions = (
      <>
        <DialogButton onClick={dismiss}>取消</DialogButton>
        <DialogButton onClick={() => openURL(update.releaseURL)}>前往下载</DialogButton>
        <DialogButton primary disabled={preparing} onClick={() => void startUpdate()}>
          {preparing ? confirming : <><RotateCw className="h-4 w-4" /> 重试</>}
        </DialogButton>
      </>
    );
  } else if (phase === "installing") {
    // 系统安装界面关掉后会回到“已下载”；这里只留一个关闭窗口的按钮。
    if (android) actions = <DialogButton onClick={dismiss}>关闭</DialogButton>;
  } else {
    actions = (
      <>
        <DialogButton onClick={dismiss}>取消</DialogButton>
        {!update.required && <DialogButton onClick={skipVersion}>跳过此版本</DialogButton>}
        <DialogButton primary disabled={preparing} onClick={() => void startUpdate()}>
          {preparing ? confirming : <><Download className="h-4 w-4" /> 立即更新</>}
        </DialogButton>
      </>
    );
  }

  return (
    <Modal open={open} onClose={dismiss} title="发现新版本" width={500}>
      <div className="flex flex-col gap-4">
        <div>
          <div className="text-[22px] font-semibold leading-tight tracking-[-0.01em] text-[var(--accent)]">
            v{update.latestVersion}
          </div>
          <p className="m-0 mt-1.5 text-[13px] text-zinc-600 dark:text-zinc-300">
            当前版本 v{update.currentVersion}，新版本已可用。
          </p>
          {details && <p className="m-0 mt-0.5 text-[11.5px] text-zinc-500 dark:text-zinc-400">{details}</p>}
        </div>

        {update.required && (
          <p className="m-0 flex items-start gap-1.5 text-[12px] leading-5 text-amber-600 dark:text-amber-400">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            当前版本已停止支持，请更新到新版本。
          </p>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[12px] font-semibold text-zinc-500 dark:text-zinc-400">
              更新内容
              {entries.length > 1 && <span className="font-normal text-zinc-400 dark:text-zinc-500"> · 包含 {entries.length} 个版本</span>}
            </div>
            <div className="flex items-center gap-3">
              {bilingual && (
                <div role="group" aria-label="更新内容的语言" className="flex items-center gap-0.5 rounded-full bg-black/[0.05] p-0.5 dark:bg-white/[0.08]">
                  {RELEASE_NOTE_LANGUAGE_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={shownLang === option.value}
                      onClick={() => setNotesLang(option.value)}
                      className="focus-ring rounded-full"
                    >
                      <span
                        className={`block rounded-full px-2.5 py-0.5 text-[11.5px] ${
                          shownLang === option.value
                            ? "bg-[var(--surface)] font-medium text-zinc-900 shadow-sm dark:text-zinc-100"
                            : "text-zinc-500 dark:text-zinc-400"
                        }`}
                      >
                        {option.label}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {update.releaseURL && (
                <a
                  href={update.releaseURL}
                  onClick={(event) => {
                    event.preventDefault();
                    openURL(update.releaseURL);
                  }}
                  className="inline-flex items-center gap-1 text-[12px] text-[var(--accent)] underline-offset-2 hover:underline"
                >
                  发布页 <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
          <div
            key={shownLang}
            lang={shownLang === "zh" ? "zh-CN" : "en"}
            className={`max-h-[min(320px,45vh)] overflow-y-auto border border-black/[0.06] bg-black/[0.02] px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.04] ${usesFluentUI ? "rounded-[8px]" : "rounded-[14px]"}`}
          >
            {entries.length > 1 ? (
              entries.map((entry, index) => (
                <section key={entry.version} className={index > 0 ? "mt-4" : ""}>
                  {/* 版本号那一行滚动时贴在顶上，看得出正在读哪个版本。 */}
                  <div
                    className={`sticky -top-3 z-[1] -mx-4 mb-2 flex items-center gap-2 border-b border-black/[0.06] bg-white px-4 pb-1.5 text-[13px] font-semibold text-zinc-900 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-100 ${index === 0 ? "-mt-3 pt-3" : "pt-1.5"}`}
                  >
                    <span>v{entry.version}</span>
                    {formatReleaseDate(entry.publishedAt) && (
                      <span className="text-[11.5px] font-normal text-zinc-500 dark:text-zinc-400">{formatReleaseDate(entry.publishedAt)}</span>
                    )}
                    {entry.releaseURL && (
                      <a
                        href={entry.releaseURL}
                        aria-label={`v${entry.version} 的发布页`}
                        title={`v${entry.version} 的发布页`}
                        onClick={(event) => {
                          event.preventDefault();
                          openURL(entry.releaseURL);
                        }}
                        className="ml-auto inline-flex h-6 w-6 items-center justify-center text-zinc-400 hover:text-[var(--accent)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                  <UpdateNotesBody
                    markdown={entry.body}
                    hasNotes={views[index].zh.length > 0}
                    lang={views[index].bilingual ? shownLang : "zh"}
                    onOpenLink={openURL}
                  />
                </section>
              ))
            ) : (
              <UpdateNotesBody markdown={entries[0]?.body ?? ""} hasNotes={(views[0]?.zh.length ?? 0) > 0} lang={shownLang} onOpenLink={openURL} />
            )}
          </div>
        </div>

        {update.canInstall ? (
          <UpdateProgress update={update} progress={progress} />
        ) : (
          <p className="m-0 text-[12px] leading-5 text-zinc-500 dark:text-zinc-400">
            {update.manualReason || "请前往发布页下载新版本。"}
          </p>
        )}

        {actions && <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}
      </div>
    </Modal>
  );
}

// 全局样式把按钮的内边距、边框、背景和文字颜色都重置掉了，Tailwind 写在 <button> 上的这些类不会生效：
// 背景和圆角交给平台按钮类，内边距、字号和颜色写在内层 span 上。
function UpdateNotesBody({
  markdown,
  hasNotes,
  lang,
  onOpenLink,
}: {
  markdown: string;
  hasNotes: boolean;
  lang: ReleaseNoteLanguage;
  onOpenLink: (href: string) => void;
}) {
  if (!hasNotes) return <p className="m-0 text-[13px] text-zinc-500 dark:text-zinc-400">这个版本没有附带更新说明，可以在发布页查看详情。</p>;
  return <ReleaseNotes markdown={markdown} onOpenLink={onOpenLink} lang={lang} />;
}

function DialogButton({
  primary = false,
  disabled = false,
  onClick,
  children,
}: {
  primary?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const { usesFluentUI } = usePlatform();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex min-h-[34px] items-center justify-center disabled:cursor-default disabled:opacity-60 ${
        usesFluentUI ? "rounded-[8px]" : "rounded-full"
      } ${primary ? "liquid-primary-button" : "platform-action-btn ring-1 ring-inset ring-black/[0.1] dark:ring-white/[0.12]"}`}
    >
      <span className={`inline-flex items-center gap-1.5 px-4 text-[13px] ${primary ? "font-medium text-white" : "text-zinc-700 dark:text-zinc-200"}`}>
        {children}
      </span>
    </button>
  );
}

function UpdateProgress({ update, progress }: { update: AppUpdateInfo; progress: AppUpdateStatus }) {
  if (progress.phase === "downloading") {
    const percent = appUpdateProgressPercent(progress);
    const received = formatUpdateSize(progress.received) || "0 B";
    const total = formatUpdateSize(progress.total);
    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-[12px] text-zinc-600 dark:text-zinc-300">
          <span>正在下载更新…</span>
          {percent !== null && <span className="tabular-nums">{percent}%</span>}
        </div>
        <div
          role="progressbar"
          aria-label="下载进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
          className="h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]"
        >
          <div
            className={`h-full rounded-full bg-[var(--accent)] transition-[width] duration-300 ${percent === null ? "w-1/3 animate-pulse" : ""}`}
            style={percent === null ? undefined : { width: `${percent}%` }}
          />
        </div>
        <div className="text-[11.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
          {total ? `${received} / ${total}` : `已下载 ${received}`} · 关闭窗口后会在后台继续下载
        </div>
      </div>
    );
  }
  if (progress.phase === "ready") {
    return (
      <div className="flex flex-col gap-1">
        <p className="m-0 flex items-center gap-1.5 text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400">
          <CircleCheck className="h-4 w-4" /> 更新已下载完成
        </p>
        <p className="m-0 text-[12px] leading-5 text-zinc-500 dark:text-zinc-400">
          {readyHint(update.installKind)}
        </p>
        {progress.error && <UpdateError status={progress} />}
      </div>
    );
  }
  if (progress.phase === "installing") {
    return (
      <p className="m-0 flex items-center gap-1.5 text-[12.5px] text-zinc-600 dark:text-zinc-300">
        <LoaderCircle className="h-4 w-4 animate-spin" />
        {update.installKind === "android" ? "请在系统界面中完成安装…" : "正在安装更新，Image Studio 即将关闭…"}
      </p>
    );
  }
  if (progress.phase === "error") {
    return <UpdateError status={progress} />;
  }
  return null;
}

function readyHint(installKind: string | undefined): string {
  if (installKind === "windows-installer") return "安装时会请求管理员权限，完成后自动重新打开 Image Studio。";
  if (installKind === "android") {
    return "点击安装后会打开系统安装界面，第一次需要允许 Image Studio 安装应用；装好后点「打开」即可使用新版本。";
  }
  return "安装时 Image Studio 会自动关闭，更新完成后重新打开。";
}

function UpdateError({ status }: { status: AppUpdateStatus }) {
  return (
    <p title={status.detail || undefined} className="m-0 flex items-start gap-1.5 text-[12px] leading-5 text-red-600 dark:text-red-400">
      <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      {status.error || "更新失败，请稍后重试"}
    </p>
  );
}
