import { useMemo, useState } from "react";
import { ChevronRight, ExternalLink, History, LoaderCircle, RotateCw, TriangleAlert } from "lucide-react";
import { RELEASE_NOTE_LANGUAGE_OPTIONS, useReleaseNotesLanguage } from "../../../components/common/ReleaseNotes";
import { useReleaseHistory } from "../../../components/common/useReleaseHistory";
import { openExternalURLForPlatform } from "../../../platform/android/bridge";
import { OpenExternalURL, canReadAppReleaseHistory } from "../../../platform/runtime/host";
import { useStudioStore } from "../../../state/studioStore";
import { formatReleaseDate } from "../../../lib/appUpdate";
import { buildReleaseNotesView } from "../../../lib/releaseNotes";
import { RELEASES_PAGE_URL, defaultOpenRelease, isInstalledRelease, releaseTitleSummary } from "../../../lib/releaseHistory";
import { appVersion } from "../../../lib/version";
import { WbDialog } from "./WbDialog";
import { WbReleaseNotes } from "./WbReleaseNotes";
import { cx, Seg } from "./wbPrimitives";
import "./wb-info-dialogs.css";

// 版本历史：每个正式版本一行（版本号、标题里的那句话、日期），点一下展开更新说明，
// 可以同时展开几个对照着看。装着的版本标「当前版本」并默认展开。
// 读不到时可以重试，或者去 GitHub 发布页看。
export function WbReleaseHistoryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const history = useReleaseHistory(open && canReadAppReleaseHistory());
  const releases = useMemo(() => history.history?.releases ?? [], [history.history]);
  const currentVersion = history.history?.currentVersion || appVersion;
  const views = useMemo(() => releases.map((release) => buildReleaseNotesView(release.body)), [releases]);
  const [notesLang, setNotesLang] = useReleaseNotesLanguage();
  // 用户点过的版本记在这里，没点过的按默认（只展开装着的那个）。
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const pushToast = useStudioStore((state) => state.pushToast);

  const defaultOpen = defaultOpenRelease(releases, currentVersion);
  const isOpen = (version: string) => toggled[version] ?? version === defaultOpen;
  const bilingual = views.some((view) => view.bilingual);
  const shownLang = bilingual ? notesLang : "zh";
  const openURL = (url: string) => {
    openExternalURLForPlatform(url, OpenExternalURL).catch(() => pushToast("无法打开链接", "error"));
  };

  let body;
  if (history.status === "ready" && releases.length > 0) {
    body = (
      <ul className="wb-rh-list">
        {releases.map((release, index) => {
          const expanded = isOpen(release.version);
          const summary = releaseTitleSummary(release.title, release.version);
          const date = formatReleaseDate(release.publishedAt);
          const view = views[index];
          const lang = view.bilingual ? shownLang : "zh";
          return (
            <li key={release.version} className={cx("wb-rh-item", expanded && "is-open")}>
              <button
                type="button"
                className="wb-rh-row"
                aria-expanded={expanded}
                onClick={() => setToggled((previous) => ({ ...previous, [release.version]: !expanded }))}
              >
                <ChevronRight className="wb-xs wb-rh-chev" aria-hidden="true" />
                <span className="wb-rh-ver wb-num">v{release.version}</span>
                {isInstalledRelease(release.version, currentVersion) ? <span className="wb-tag is-accent">当前版本</span> : null}
                <span className="wb-rh-sum">{(shownLang === "en" && summary.en) || summary.zh}</span>
                {date ? <span className="wb-rh-date wb-num">{date}</span> : null}
              </button>
              {expanded ? (
                <div className="wb-rh-notes" lang={lang === "zh" ? "zh-CN" : "en"}>
                  {view[lang].length > 0 ? (
                    <WbReleaseNotes blocks={view[lang]} onOpenLink={openURL} />
                  ) : (
                    <p className="wb-upd-blank">这个版本没有附带更新说明。</p>
                  )}
                  <button type="button" className="wb-link wb-rh-page" onClick={() => openURL(release.releaseURL || RELEASES_PAGE_URL)}>
                    v{release.version} 的发布页<ExternalLink className="wb-xs" />
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  } else if (history.status === "error") {
    body = (
      <div className="wb-rh-state is-error" role="alert">
        <TriangleAlert aria-hidden="true" />
        <p className="wb-rh-state-t">暂时读不到版本历史</p>
        <p className="wb-rh-state-d">{history.error}</p>
        <div className="wb-rh-state-acts">
          <button type="button" className="wb-btn is-sm" onClick={history.retry}>
            <RotateCw className="wb-sm" /> 重试
          </button>
          <button type="button" className="wb-btn is-sm" onClick={() => openURL(RELEASES_PAGE_URL)}>
            <ExternalLink className="wb-sm" /> 去 GitHub 查看
          </button>
        </div>
      </div>
    );
  } else if (history.status === "idle") {
    // 宿主读不了版本历史（入口本来就不显示，这里只是兜底）。
    body = (
      <div className="wb-rh-state">
        <History aria-hidden="true" />
        <p className="wb-rh-state-t">这个版本的应用读不到版本历史</p>
        <button type="button" className="wb-btn is-sm" onClick={() => openURL(RELEASES_PAGE_URL)}>
          <ExternalLink className="wb-sm" /> 去 GitHub 查看
        </button>
      </div>
    );
  } else {
    body = (
      <div className="wb-rh-state">
        <LoaderCircle className="wb-spin" aria-hidden="true" />
        <p className="wb-rh-state-t">正在读取版本历史…</p>
      </div>
    );
  }

  return (
    <WbDialog open={open} onClose={onClose} title="版本历史" icon={<History />} width={600} height={640} bodyClassName="wb-rh">
      <div className="wb-row wb-rh-bar">
        <span className="wb-hint">
          {history.status === "ready" ? <><span className="wb-num">{releases.length}</span> 个版本 · </> : null}
          当前 <span className="wb-num">v{currentVersion}</span>
        </span>
        <span className="wb-upd-sec-tools">
          {bilingual ? (
            <Seg size="sm" value={shownLang} options={RELEASE_NOTE_LANGUAGE_OPTIONS} onChange={setNotesLang} ariaLabel="更新内容的语言" />
          ) : null}
          <button type="button" className="wb-link wb-upd-release" onClick={() => openURL(RELEASES_PAGE_URL)}>
            全部发布<ExternalLink className="wb-xs" />
          </button>
        </span>
      </div>
      {body}
    </WbDialog>
  );
}
