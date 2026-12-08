import { useMemo, type ReactNode } from "react";
import { CircleCheck, Download, ExternalLink, LoaderCircle, RotateCw, TriangleAlert } from "lucide-react";
import { RELEASE_NOTE_LANGUAGE_OPTIONS, useReleaseNotesLanguage } from "../../../components/common/ReleaseNotes";
import { useReleaseHistory } from "../../../components/common/useReleaseHistory";
import { OpenExternalURL, canReadAppReleaseHistory } from "../../../platform/runtime/host";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { openExternalURLForPlatform } from "../../../platform/android/bridge";
import { scheduleCompatibilityExport } from "../../../lib/compatState";
import {
  IDLE_APP_UPDATE_STATUS,
  appUpdateProgressPercent,
  formatReleaseDate,
  formatUpdateSize,
} from "../../../lib/appUpdate";
import { buildReleaseNotesView, type ReleaseNoteBlock } from "../../../lib/releaseNotes";
import { updateNotesEntries } from "../../../lib/releaseHistory";
import type { AppUpdateInfo, AppUpdateStatus } from "../../../types/domain";
import { WbDialog } from "./WbDialog";
import { WbReleaseNotes } from "./WbReleaseNotes";
import { SettingsNote } from "./WbSettingsKit";
import { cx, Seg } from "./wbPrimitives";
import "./wb-info-dialogs.css";

// 应用内更新：版本号 + 更新说明 + 下载 / 安装进度。流程、文案和按钮都跟旧弹窗
// 一致（WbDialogGates 只在 appUpdateModalOpen 且有更新时挂载它），这里只换外观。
// 关闭（Esc / × / 点背景）和旧弹窗一样只是收起窗口，下载会在后台继续。
export function WbAppUpdateDialog() {
  const {
    appUpdate: update,
    appUpdateModalOpen: open,
    appUpdateStatus: status,
    appUpdatePreparing: preparing,
    dismissAppUpdateModal: dismiss,
    ignoreAppUpdate: ignore,
    startAppUpdate: startUpdate,
    cancelAppUpdate: cancelUpdate,
    installAppUpdate: installUpdate,
    pushToast,
  } = useStudioFields([
    "appUpdate",
    "appUpdateModalOpen",
    "appUpdateStatus",
    "appUpdatePreparing",
    "dismissAppUpdateModal",
    "ignoreAppUpdate",
    "startAppUpdate",
    "cancelAppUpdate",
    "installAppUpdate",
    "pushToast",
  ]);
  // Bilingual notes show one language at a time; the choice is remembered.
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
  const bilingual = views.some((view) => view.bilingual);
  const shownLang = bilingual ? notesLang : "zh";
  // 点了更新 / 安装以后先确认一次最新版本，确认期间主按钮转圈。
  const confirming = (
    <>
      <LoaderCircle className="wb-sm wb-spin" />正在确认最新版本…
    </>
  );

  // 安装中不再提供按钮，进度区已经说明应用即将关闭。
  let actions: ReactNode = null;
  if (!update.canInstall) {
    actions = (
      <>
        <button type="button" className="wb-btn-primary is-plain" onClick={() => openURL(update.releaseURL)}>
          <ExternalLink className="wb-sm" />前往下载
        </button>
        {!update.required && <button type="button" className="wb-btn" onClick={skipVersion}>跳过此版本</button>}
        <button type="button" className="wb-btn" onClick={dismiss}>取消</button>
      </>
    );
  } else if (phase === "downloading") {
    actions = (
      <>
        <button type="button" className="wb-btn-primary is-plain" onClick={dismiss}>后台下载</button>
        <button type="button" className="wb-btn" onClick={() => void cancelUpdate()}>取消下载</button>
      </>
    );
  } else if (phase === "ready") {
    actions = (
      <>
        <button type="button" className="wb-btn-primary is-plain" disabled={preparing} onClick={() => void installUpdate()}>
          {preparing ? confirming : (
            <>
              {progress.error ? <RotateCw className="wb-sm" /> : <CircleCheck className="wb-sm" />}
              {progress.error ? "重试安装" : android ? "立即安装" : "立即安装并重启"}
            </>
          )}
        </button>
        <button type="button" className="wb-btn" onClick={dismiss}>稍后</button>
      </>
    );
  } else if (phase === "error") {
    actions = (
      <>
        <button type="button" className="wb-btn-primary is-plain" disabled={preparing} onClick={() => void startUpdate()}>
          {preparing ? confirming : <><RotateCw className="wb-sm" />重试</>}
        </button>
        <button type="button" className="wb-btn" onClick={() => openURL(update.releaseURL)}>前往下载</button>
        <button type="button" className="wb-btn" onClick={dismiss}>取消</button>
      </>
    );
  } else if (phase === "installing") {
    // 系统安装界面关掉后会回到“已下载”；这里只留一个关闭窗口的按钮。
    if (android) actions = <button type="button" className="wb-btn" onClick={dismiss}>关闭</button>;
  } else {
    actions = (
      <>
        <button type="button" className="wb-btn-primary is-plain" disabled={preparing} onClick={() => void startUpdate()}>
          {preparing ? confirming : <><Download className="wb-sm" />立即更新</>}
        </button>
        {!update.required && <button type="button" className="wb-btn" onClick={skipVersion}>跳过此版本</button>}
        <button type="button" className="wb-btn" onClick={dismiss}>取消</button>
      </>
    );
  }

  return (
    <WbDialog
      open
      onClose={dismiss}
      title="发现新版本"
      icon={<Download />}
      width={560}
      bodyClassName="wb-upd"
      footer={actions}
    >
      <div className="wb-upd-id">
        <div className="wb-upd-top">
          <span className="wb-upd-ver wb-num">v{update.latestVersion}</span>
          {update.required ? <span className="wb-tag is-warn">必须更新</span> : null}
          {releaseDate ? <span className="wb-tag">发布于 {releaseDate}</span> : null}
          {packageSize ? <span className="wb-tag">安装包 {packageSize}</span> : null}
        </div>
        <p className="wb-upd-now">当前版本 v{update.currentVersion}，新版本已可用。</p>
      </div>

      {update.required ? <SettingsNote tone="warn">当前版本已停止支持，请更新到新版本。</SettingsNote> : null}

      <section className="wb-upd-sec">
        <div className="wb-row wb-upd-sec-h">
          <span className="wb-lbl">
            更新内容
            {entries.length > 1 ? <span className="wb-upd-span"> · 包含 {entries.length} 个版本</span> : null}
          </span>
          <span className="wb-upd-sec-tools">
            {bilingual ? (
              <Seg
                size="sm"
                value={shownLang}
                options={RELEASE_NOTE_LANGUAGE_OPTIONS}
                onChange={setNotesLang}
                ariaLabel="更新内容的语言"
              />
            ) : null}
            {update.releaseURL ? (
              <button type="button" className="wb-link wb-upd-release" onClick={() => openURL(update.releaseURL)}>
                发布页<ExternalLink className="wb-xs" />
              </button>
            ) : null}
          </span>
        </div>
        {/* Keyed by language so switching starts again at the top. */}
        <div key={shownLang} className="wb-upd-notes wb-scroll" lang={shownLang === "zh" ? "zh-CN" : "en"}>
          {entries.length > 1 ? (
            entries.map((entry, index) => (
              <section key={entry.version} className="wb-upd-rel">
                <div className="wb-upd-rel-h">
                  <span className="wb-num">v{entry.version}</span>
                  {formatReleaseDate(entry.publishedAt) ? (
                    <span className="wb-upd-rel-date wb-num">{formatReleaseDate(entry.publishedAt)}</span>
                  ) : null}
                  {entry.releaseURL ? (
                    <button
                      type="button"
                      className="wb-icon-btn wb-upd-rel-link"
                      data-tip={`v${entry.version} 的发布页`}
                      aria-label={`v${entry.version} 的发布页`}
                      onClick={() => openURL(entry.releaseURL)}
                    >
                      <ExternalLink className="wb-xs" />
                    </button>
                  ) : null}
                </div>
                <UpdateNotesBody blocks={views[index][views[index].bilingual ? shownLang : "zh"]} onOpenLink={openURL} />
              </section>
            ))
          ) : (
            <UpdateNotesBody blocks={views[0]?.[shownLang] ?? []} onOpenLink={openURL} />
          )}
        </div>
      </section>

      {update.canInstall ? (
        <UpdateProgress update={update} progress={progress} />
      ) : (
        <SettingsNote>{update.manualReason || "请前往发布页下载新版本。"}</SettingsNote>
      )}
    </WbDialog>
  );
}

function UpdateNotesBody({ blocks, onOpenLink }: { blocks: ReleaseNoteBlock[]; onOpenLink: (href: string) => void }) {
  if (blocks.length === 0) return <p className="wb-upd-blank">这个版本没有附带更新说明，可以在发布页查看详情。</p>;
  return <WbReleaseNotes blocks={blocks} onOpenLink={onOpenLink} />;
}

function UpdateProgress({ update, progress }: { update: AppUpdateInfo; progress: AppUpdateStatus }) {
  if (progress.phase === "downloading") {
    const percent = appUpdateProgressPercent(progress);
    const received = formatUpdateSize(progress.received) || "0 B";
    const total = formatUpdateSize(progress.total);
    return (
      <div className="wb-upd-prog">
        <div className="wb-row wb-upd-prog-h">
          <span>正在下载更新…</span>
          {percent !== null && <span className="wb-num">{percent}%</span>}
        </div>
        <div
          className="wb-upd-bar"
          role="progressbar"
          aria-label="下载进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
        >
          <span
            className={cx("wb-upd-fill", percent === null && "is-idle")}
            style={percent === null ? undefined : { width: `${percent}%` }}
          />
        </div>
        <div className="wb-hint">
          <span className="wb-num">{total ? `${received} / ${total}` : `已下载 ${received}`}</span>
          {" · 关闭窗口后会在后台继续下载"}
        </div>
      </div>
    );
  }
  if (progress.phase === "ready") {
    return (
      <>
        <div className="wb-upd-note is-ok">
          <CircleCheck aria-hidden="true" />
          <div className="wb-upd-note-body">
            <p className="wb-upd-note-t">更新已下载完成</p>
            <p className="wb-upd-note-d">{readyHint(update.installKind)}</p>
          </div>
        </div>
        {progress.error && <UpdateError status={progress} />}
      </>
    );
  }
  if (progress.phase === "installing") {
    return (
      <div className="wb-upd-note is-busy">
        <LoaderCircle className="wb-spin" aria-hidden="true" />
        <div className="wb-upd-note-body">
          {update.installKind === "android" ? "请在系统界面中完成安装…" : "正在安装更新，Image Studio 即将关闭…"}
        </div>
      </div>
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
    // detail 是底层错误，只放在原生 title 里，便于排查又不占版面。
    <div className="wb-upd-note is-danger" role="alert" title={status.detail || undefined}>
      <TriangleAlert aria-hidden="true" />
      <div className="wb-upd-note-body">{status.error || "更新失败，请稍后重试"}</div>
    </div>
  );
}
