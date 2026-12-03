import type { AppUpdateInfo } from "../types/domain";
import type { AppUpdateInfoLike, AppUpdateOutcomeLike, AppUpdateStatusLike } from "../platform/runtime/hostTypes.ts";
import type { StudioState } from "./studioStore.types";
import {
  appUpdateOutcomeToast,
  isAppUpdateBusy,
  normalizeAppUpdateInfo,
  normalizeAppUpdateOutcome,
  normalizeAppUpdateStatus,
} from "../lib/appUpdate.ts";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

// 更新动作用到的宿主接口；单独注入，方便测试替换。
export type AppUpdateHost = {
  checkForAppUpdate: () => Promise<AppUpdateInfoLike | null>;
  checkForAppUpdateManually: () => Promise<AppUpdateInfoLike | null>;
  startAppUpdate: () => Promise<AppUpdateStatusLike>;
  cancelAppUpdate: () => Promise<AppUpdateStatusLike | null>;
  getAppUpdateStatus: () => Promise<AppUpdateStatusLike | null>;
  installAppUpdate: () => Promise<void>;
  consumeAppUpdateOutcome: () => Promise<AppUpdateOutcomeLike | null>;
  onAppUpdateStatus: (callback: (status: AppUpdateStatusLike) => void) => () => void;
};

// startup：启动后检查，有新版本直接弹窗；periodic：定时检查，只用提示条告知；
// manual：用户在设置里点“检查更新”，不受分批推送和“跳过此版本”限制，并告知结果。
export type AppUpdateCheckMode = "startup" | "periodic" | "manual";

export type AppUpdateCheckResult = {
  info: AppUpdateInfo | null;
  // 是否弹出了更新窗口。
  shown: boolean;
};

export function createAppUpdateActions(store: StateAdapter, host: AppUpdateHost) {
  // 定时检查发现的同一个版本只提示一次。
  let announcedReleaseTag = "";

  const toast: StudioState["pushToast"] = (...args) => store.getState().pushToast(...args);

  function applyStatus(raw: unknown) {
    const status = normalizeAppUpdateStatus(raw);
    const previous = store.getState().appUpdateStatus;
    store.setState({ appUpdateStatus: status });
    if (status.phase === "ready" && previous.phase === "downloading" && !store.getState().appUpdateModalOpen) {
      toast(`v${status.version} 已下载完成`, "success", 0, {
        label: "立即安装",
        onClick: () => store.setState({ appUpdateModalOpen: true }),
      });
    }
  }

  async function refreshStatus() {
    const status = await host.getAppUpdateStatus().catch(() => null);
    if (status) applyStatus(status);
  }

  async function checkForAppUpdates(mode: AppUpdateCheckMode): Promise<AppUpdateCheckResult> {
    const manual = mode === "manual";
    if (!manual && !store.getState().autoCheckAppUpdates) return { info: null, shown: false };
    if (manual) store.setState({ appUpdateChecking: true });
    let info: AppUpdateInfo | null;
    try {
      info = normalizeAppUpdateInfo(await (manual ? host.checkForAppUpdateManually() : host.checkForAppUpdate()));
    } catch (error) {
      if (manual) toast(`检查更新失败：${errorMessage(error)}`, "error");
      return { info: null, shown: false };
    } finally {
      if (manual) store.setState({ appUpdateChecking: false });
    }
    // 检查会更新后端记住的可安装版本，同步一下下载状态。
    await refreshStatus();

    if (!info?.hasUpdate) {
      if (manual) {
        if (info) toast(`已是最新版本 v${info.currentVersion}`, "success");
        else toast("暂时无法获取更新信息，请稍后再试", "warn");
      }
      return { info, shown: false };
    }
    const state = store.getState();
    // 正在下载或安装其他版本时不打断。
    if (isAppUpdateBusy(state.appUpdateStatus) && state.appUpdateStatus.version !== info.latestVersion) {
      return { info, shown: false };
    }
    if (!manual && !info.required && info.releaseTag === state.ignoredReleaseTag) {
      return { info, shown: false };
    }
    if (mode === "periodic") {
      store.setState({ appUpdate: info });
      if (announcedReleaseTag !== info.releaseTag && !store.getState().appUpdateModalOpen) {
        announcedReleaseTag = info.releaseTag;
        toast(`发现新版本 v${info.latestVersion}`, "info", 0, {
          label: "查看",
          onClick: () => store.setState({ appUpdateModalOpen: true }),
        });
      }
      return { info, shown: false };
    }
    announcedReleaseTag = info.releaseTag;
    store.setState({ appUpdate: info, appUpdateModalOpen: true });
    return { info, shown: true };
  }

  return {
    checkForAppUpdates,
    applyStatus,

    openAppUpdateModal() {
      if (store.getState().appUpdate) store.setState({ appUpdateModalOpen: true });
    },

    async startAppUpdate() {
      try {
        applyStatus(await host.startAppUpdate());
      } catch (error) {
        toast(`无法开始下载：${errorMessage(error)}`, "error");
        await refreshStatus();
      }
    },

    async cancelAppUpdate() {
      const status = await host.cancelAppUpdate().catch(() => null);
      if (status) applyStatus(status);
    },

    async installAppUpdate() {
      try {
        // 成功后应用会在片刻后退出，状态由 app-update:status 事件更新。
        await host.installAppUpdate();
      } catch (error) {
        await refreshStatus();
        // 更新窗口里会显示错误；窗口关着时用提示条告知。
        if (!store.getState().appUpdateModalOpen) toast(errorMessage(error), "error");
      }
    },

    // 订阅后端推送的下载 / 安装进度，并读取一次当前状态。
    watchAppUpdateStatus(): () => void {
      const off = host.onAppUpdateStatus(applyStatus);
      void refreshStatus();
      return off;
    },

    // 启动后提示上次应用内更新是否成功（只提示一次）。
    async reportAppUpdateOutcome() {
      const outcome = normalizeAppUpdateOutcome(await host.consumeAppUpdateOutcome().catch(() => null));
      const message = appUpdateOutcomeToast(outcome);
      if (message) toast(message.text, message.kind, message.kind === "warn" ? 8000 : outcome.renamedTo ? 15000 : 5000);
    },
  };
}

function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error && error.message) return error.message;
  return String(error ?? "未知错误");
}
