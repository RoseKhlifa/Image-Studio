import { ExternalLink } from "lucide-react";
import { Modal } from "./Modal";
import { ReleaseNotes } from "./ReleaseNotes";
import { OpenExternalURL } from "../../platform/runtime/host";
import { useStudioStore } from "../../state/studioStore";
import { usePlatform } from "../../platform/context";
import { openExternalURLForPlatform } from "../../platform/android/bridge";
import { scheduleCompatibilityExport } from "../../lib/compatState";
import { formatReleaseDate, formatUpdateSize } from "../../lib/appUpdate";
import { parseReleaseNotes } from "../../lib/releaseNotes";

export function AppUpdateModal() {
  const update = useStudioStore((state) => state.appUpdate);
  const open = useStudioStore((state) => state.appUpdateModalOpen);
  const dismiss = useStudioStore((state) => state.dismissAppUpdateModal);
  const ignore = useStudioStore((state) => state.ignoreAppUpdate);
  const pushToast = useStudioStore((state) => state.pushToast);
  const { usesFluentUI } = usePlatform();

  if (!open || !update) return null;

  const openURL = (url: string) => {
    openExternalURLForPlatform(url, OpenExternalURL).catch(() => pushToast("无法打开链接", "error"));
  };
  const skipVersion = () => {
    ignore(update.releaseTag);
    scheduleCompatibilityExport(useStudioStore.getState());
    pushToast(`已跳过 v${update.latestVersion}，有更新的版本时会再提醒`, "success");
  };

  const shape = usesFluentUI ? "rounded-[8px]" : "rounded-full";
  const secondaryButton = `inline-flex min-h-[36px] items-center justify-center gap-1.5 border border-black/[0.08] px-4 text-[13px] text-zinc-700 transition-colors hover:bg-black/[0.04] dark:border-white/[0.08] dark:text-zinc-200 dark:hover:bg-white/[0.06] ${shape}`;
  const primaryButton = `liquid-primary-button inline-flex min-h-[36px] items-center justify-center gap-1.5 bg-[var(--accent)] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[var(--accent-2)] disabled:cursor-default disabled:opacity-60 ${shape}`;
  const releaseDate = formatReleaseDate(update.publishedAt);
  const packageSize = formatUpdateSize(update.downloadSize);
  const details = [releaseDate && `发布于 ${releaseDate}`, packageSize && `安装包 ${packageSize}`].filter(Boolean).join(" · ");
  const hasNotes = parseReleaseNotes(update.body ?? "").length > 0;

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

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[12px] font-semibold text-zinc-500 dark:text-zinc-400">更新内容</div>
            {update.releaseURL && (
              <button
                type="button"
                onClick={() => openURL(update.releaseURL)}
                className="inline-flex items-center gap-1 text-[12px] text-[var(--accent)] underline-offset-2 hover:underline"
              >
                发布页 <ExternalLink className="h-3 w-3" />
              </button>
            )}
          </div>
          <div className={`max-h-[min(320px,45vh)] overflow-y-auto border border-black/[0.06] bg-black/[0.02] px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.04] ${usesFluentUI ? "rounded-[8px]" : "rounded-[14px]"}`}>
            {hasNotes ? (
              <ReleaseNotes markdown={update.body ?? ""} onOpenLink={openURL} />
            ) : (
              <p className="m-0 text-[13px] text-zinc-500 dark:text-zinc-400">这个版本没有附带更新说明，可以在发布页查看详情。</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={dismiss} className={secondaryButton}>
            取消
          </button>
          <button type="button" onClick={skipVersion} className={secondaryButton}>
            跳过此版本
          </button>
          <button type="button" onClick={() => openURL(update.releaseURL)} className={primaryButton}>
            <ExternalLink className="h-4 w-4" /> 前往下载
          </button>
        </div>
      </div>
    </Modal>
  );
}
