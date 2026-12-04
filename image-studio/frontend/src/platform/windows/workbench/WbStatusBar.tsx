import { useEffect, useState } from "react";
import { FolderOpen, Github, LoaderCircle, MessageSquare, Star } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { GetOutputDir, OpenExternalURL, OpenOutputDir } from "../../../platform/runtime/host";
import { openExternalURLForPlatform, openOutputLocationForPlatform } from "../../../platform/android/bridge";
import { appVersion } from "../../../lib/version";
import { qualityLabel, sizeLabel } from "../../../components/history/historyLabels";
import { cx } from "./wbPrimitives";

const REPO_URL = "https://github.com/RoseKhlifa/Image-Studio";
const ISSUES_URL = "https://github.com/RoseKhlifa/Image-Studio/issues";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function WbStatusBar() {
  const { history, historyHasMore, currentImage, appUpdate, settingsOpen, pushToast, openAppUpdateModal, checkForAppUpdatesManually, openStarPrompt } = useStudioFields([
    "history", "historyHasMore", "currentImage", "appUpdate", "settingsOpen", "pushToast",
    "openAppUpdateModal", "checkForAppUpdatesManually", "openStarPrompt",
  ]);
  const [outputDir, setOutputDir] = useState("");

  // The output folder can change in settings, so read it again whenever the
  // settings panel closes.
  useEffect(() => {
    if (settingsOpen) return;
    let alive = true;
    GetOutputDir().then((dir) => {
      if (alive) setOutputDir(dir);
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [settingsOpen]);

  // 今日 = 本地日历当天 00:00 起，不是最近 24 小时。
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayCount = history.filter((item) => item.createdAt >= todayStart.getTime()).length;
  const updateReady = !!appUpdate?.hasUpdate;

  function openExternal(url: string) {
    openExternalURLForPlatform(url, OpenExternalURL).catch(() => pushToast("无法打开浏览器", "error"));
  }

  return (
    <footer className="wb-statusbar">
      <div className="wb-sb-l">
        <WbRunStatus />
        <span className="wb-sb-div" />
        <span className="wb-sb-item wb-num" data-tip="本地历史记录">今日 {todayCount} · 共 {history.length}{historyHasMore ? "+" : ""}</span>
        <span className="wb-sb-div" />
        <button
          type="button"
          className="wb-sb-item"
          data-tip="打开输出文件夹"
          onClick={() => openOutputLocationForPlatform(OpenOutputDir).catch((error) => pushToast(error?.message ?? "无法打开保存位置", "warn"))}
        >
          <FolderOpen />
          <span className="wb-sb-path">{outputDir || "输出文件夹"}</span>
        </button>
      </div>
      <div className="wb-sb-r">
        {currentImage ? (
          <>
            <span className="wb-sb-item wb-num">
              <span className="wb-sb-text">
                {[sizeLabel(currentImage.size), qualityLabel(currentImage.quality), currentImage.elapsedSec ? `${currentImage.elapsedSec}s` : null].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span className="wb-sb-div" />
          </>
        ) : null}
        <button
          type="button"
          className={cx("wb-sb-item wb-num", updateReady && "is-accent")}
          data-tip={updateReady ? `有新版本 ${appUpdate?.latestVersion ?? ""}|点击查看更新` : "检查更新"}
          onClick={() => (updateReady ? openAppUpdateModal() : void checkForAppUpdatesManually())}
        >
          v{appVersion}{updateReady ? " · 有更新" : ""}
        </button>
        <button type="button" className="wb-sb-item" aria-label="GitHub 仓库" data-tip="GitHub 仓库" onClick={() => openExternal(REPO_URL)}>
          <Github />
        </button>
        <button type="button" className="wb-sb-item" aria-label="给项目点个 Star" data-tip="给项目点个 Star" onClick={openStarPrompt}>
          <Star className="wb-sb-star" fill="currentColor" strokeWidth={1.5} />
        </button>
        <button type="button" className="wb-sb-item" aria-label="反馈问题" data-tip="反馈问题|在 GitHub 上提 issue" onClick={() => openExternal(ISSUES_URL)}>
          <MessageSquare />
        </button>
      </div>
    </footer>
  );
}

// Re-renders every 100 ms while a job runs, so it stays a small leaf.
function WbRunStatus() {
  const { isRunning, progress, jobsTotal, jobsCompleted, runningJobs, recentDurations, apiKey, baseURL } = useStudioFields([
    "isRunning", "progress", "jobsTotal", "jobsCompleted", "runningJobs", "recentDurations", "apiKey", "baseURL",
  ]);
  const backgroundRunning = useStudioStore((state) => state.workspaces.reduce((sum, workspace) => (
    workspace.id === state.activeWorkspaceId ? sum : sum + (workspace.runningJobIds?.length ?? 0)
  ), 0));
  const [now, setNow] = useState(() => Date.now());
  const [anchor, setAnchor] = useState(() => ({ elapsed: 0, at: Date.now() }));

  useEffect(() => {
    if (!isRunning) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  useEffect(() => {
    if (!progress) return;
    setAnchor({ elapsed: progress.elapsed, at: Date.now() });
  }, [progress?.elapsed, progress?.stage]);

  if (!isRunning) {
    const ready = !!apiKey.trim() && !!baseURL.trim();
    return (
      <span className="wb-sb-item">
        <span className={cx("wb-dot", backgroundRunning > 0 ? "is-busy" : ready ? "is-ok" : "is-off")} />
        <span>{backgroundRunning > 0 ? `后台运行 ${backgroundRunning}` : ready ? "就绪" : "未配置上游"}</span>
      </span>
    );
  }

  const elapsed = progress ? Math.max(progress.elapsed, anchor.elapsed + (now - anchor.at) / 1000) : 0;
  const average = recentDurations.length > 0 ? recentDurations.reduce((a, b) => a + b, 0) / recentDurations.length : 0;
  const eta = progress && average > 0 ? Math.max(0, Math.round(average - progress.elapsed)) : null;
  return (
    <span className="wb-sb-item is-accent">
      <LoaderCircle className="wb-spin" />
      <span className="wb-sb-text wb-num">
        {progress ? `${progress.stage} · ${elapsed.toFixed(1)}s · ${formatBytes(progress.bytes)}` : "正在请求…"}
        {jobsTotal > 1 ? ` · 并发 ${runningJobs.length} · ${jobsCompleted}/${jobsTotal}` : ""}
        {eta !== null ? ` · 约剩 ${eta}s` : ""}
      </span>
    </span>
  );
}
