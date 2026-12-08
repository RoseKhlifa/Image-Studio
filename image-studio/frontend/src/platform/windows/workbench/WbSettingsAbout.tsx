import { useState } from "react";
import { BookOpenText, Copy, Download, ExternalLink, Github, History, MessageCircle, MessageSquare, RefreshCw, Star } from "lucide-react";
import logo from "../../../assets/logo.svg";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { appUpdateProgressPercent } from "../../../lib/appUpdate";
import { appVersion } from "../../../lib/version";
import { openExternalURLForPlatform } from "../../../platform/android/bridge";
import { canCheckForAppUpdates, canReadAppReleaseHistory, OpenExternalURL } from "../../../platform/runtime/host";
import type { AppUpdateInfo, AppUpdateStatus } from "../../../types/domain";
import { WbReleaseHistoryDialog } from "./WbReleaseHistoryDialog";
import { SettingCard, SettingsGroup, SettingsPage, SettingsSub, SettingSwitch } from "./WbSettingsKit";
import { cx } from "./wbPrimitives";

const REPO_URL = "https://github.com/RoseKhlifa/Image-Studio";
const PROMPTS_URL = "https://github.com/RoseKhlifa/Image-Prompts";
const ISSUES_URL = "https://github.com/RoseKhlifa/Image-Studio/issues";
const LICENSE_URL = "https://www.gnu.org/licenses/agpl-3.0.html";
const QQ_GROUP = "443136349";

// 更新状态：下载进度优先，其次是已发现的新版本。
function appUpdateSummary(appUpdate: AppUpdateInfo | null, status: AppUpdateStatus): string {
  const pendingVersion = appUpdate?.hasUpdate ? appUpdate.latestVersion : "";
  if (status.phase === "downloading") {
    const percent = appUpdateProgressPercent(status);
    return `正在下载 v${status.version}${percent === null ? "" : `（${percent}%）`}`;
  }
  if (status.phase === "ready") return `v${status.version} 已下载，等待安装`;
  if (status.phase === "installing") return `正在安装 v${status.version}`;
  if (pendingVersion) return `发现新版本 v${pendingVersion}`;
  return "";
}

function openExternal(url: string) {
  openExternalURLForPlatform(url, OpenExternalURL).catch(() => undefined);
}

// 关于与反馈：版本和更新、许可证，以及社区入口。
export function WbSettingsAbout({ hidden }: { hidden?: boolean }) {
  const { appUpdate, appUpdateStatus, appUpdateChecking, autoCheckAppUpdates } = useStudioFields([
    "appUpdate", "appUpdateStatus", "appUpdateChecking", "autoCheckAppUpdates",
  ]);
  const canCheck = canCheckForAppUpdates();
  const canReadHistory = canReadAppReleaseHistory();
  const [historyOpen, setHistoryOpen] = useState(false);
  const summary = appUpdateSummary(appUpdate, appUpdateStatus);
  // 和旧设置面板一样：没发现新版本时只显示版本号（检查结果由提示条告知），
  // 下载 / 安装失败时把错误接在后面，免得看起来像一切正常。
  const status = appUpdateChecking
    ? "正在检查更新…"
    : summary || (appUpdateStatus.phase === "error" ? appUpdateStatus.error || "更新失败" : "");

  function updateAutoCheck(value: boolean) {
    const state = useStudioStore.getState();
    state.setAutoCheckAppUpdates(value);
    state.pushToast(value ? "已开启自动检查更新" : "已关闭自动检查更新", "success");
  }

  function copyQQGroup() {
    const pushToast = useStudioStore.getState().pushToast;
    navigator.clipboard.writeText(QQ_GROUP).then(
      () => pushToast("已复制群号", "success"),
      () => pushToast("复制失败", "error"),
    );
  }

  return (
    <SettingsPage hidden={hidden}>
      <div className="wb-about">
        <img className="wb-about-logo" src={logo} alt="" draggable={false} />
        <span className="wb-sc-text">
          <span className="wb-about-name">Image Studio</span>
          <span className="wb-sc-d wb-num">v{appVersion}{status ? ` · ${status}` : ""}</span>
        </span>
        {canCheck || canReadHistory ? (
          // 检查更新放最右：检查完冒出“查看更新”时，刚点过的按钮不会挪位置。
          <div className="wb-sc-ctl">
            {canCheck && appUpdate?.hasUpdate ? (
              <button type="button" className="wb-btn is-sm" onClick={() => useStudioStore.getState().openAppUpdateModal()}>
                <Download className="wb-sm" /> 查看更新
              </button>
            ) : null}
            {canReadHistory ? (
              <button type="button" className="wb-btn is-sm" onClick={() => setHistoryOpen(true)}>
                <History className="wb-sm" /> 版本历史
              </button>
            ) : null}
            {canCheck ? (
              <button
                type="button"
                className="wb-btn is-sm"
                disabled={appUpdateChecking}
                onClick={() => void useStudioStore.getState().checkForAppUpdatesManually()}
              >
                <RefreshCw className={cx("wb-sm", appUpdateChecking && "wb-spin")} />
                {appUpdateChecking ? "正在检查…" : "检查更新"}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {historyOpen ? <WbReleaseHistoryDialog open onClose={() => setHistoryOpen(false)} /> : null}

      {canCheck ? (
        <SettingsGroup>
          <SettingCard icon={<Download />} title="自动检查更新" description="启动时检查一次，之后每小时一次，手动检查也会显示已跳过的版本">
            <SettingSwitch label="自动检查更新" checked={autoCheckAppUpdates} onChange={updateAutoCheck} />
          </SettingCard>
        </SettingsGroup>
      ) : null}

      <p className="wb-hint wb-set-legal">
        Copyright © 2026 RoseKhlifa · 本程序按{" "}
        <button type="button" className="wb-link" onClick={() => openExternal(LICENSE_URL)}>GNU AGPL v3.0</button>
        {" "}发布，不提供任何担保。数据都存在本机，不上传任何服务器。
      </p>

      <SettingsSub title="社区" />
      <SettingsGroup>
        <SettingCard
          icon={<Github />}
          title="GitHub 仓库"
          description={<><span className="wb-num">RoseKhlifa/Image-Studio</span> · 好用的话点个 Star</>}
        >
          <button type="button" className="wb-btn is-sm" onClick={() => openExternal(REPO_URL)}>
            <Star className="wb-sm" /> Star
          </button>
        </SettingCard>

        <SettingCard icon={<BookOpenText />} title="提示词库 Image-Prompts" description="整理好的中文提示词和案例">
          <button type="button" className="wb-btn is-sm" onClick={() => openExternal(PROMPTS_URL)}>
            <ExternalLink className="wb-sm" /> 打开
          </button>
        </SettingCard>

        <SettingCard icon={<MessageCircle />} title="QQ 交流群" mono description={QQ_GROUP}>
          <button type="button" className="wb-btn is-sm" onClick={copyQQGroup}>
            <Copy className="wb-sm" /> 复制群号
          </button>
        </SettingCard>

        <SettingCard icon={<MessageSquare />} title="反馈问题" description="在 GitHub Issues 写清楚问题，附上版本号和截图">
          <button type="button" className="wb-btn is-sm" onClick={() => openExternal(ISSUES_URL)}>
            <ExternalLink className="wb-sm" /> 打开
          </button>
        </SettingCard>
      </SettingsGroup>
    </SettingsPage>
  );
}
