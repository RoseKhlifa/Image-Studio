import type { AppUpdateInfo } from "../types/domain";
import type { AppUpdateInfoLike, AppUpdateOutcomeLike, AppUpdateStatusLike } from "../platform/runtime/hostTypes.ts";
import type { StudioState } from "./studioStore.types";
import {
  appUpdateOutcomeToast,
  compareAppVersions,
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

export type AppUpdateActionOptions = {
  // 下载 / 安装前确认最新版本最多等多久；等不到就按手上的版本继续。
  latestCheckTimeoutMs?: number;
  now?: () => number;
};

// 网络正常时确认一次不到一秒，等不到也别让用户干等。
const LATEST_CHECK_TIMEOUT_MS = 8000;
// 一分钟内查过就不用再确认（比如启动时刚弹出的窗口）。
const LATEST_FRESH_MS = 60 * 1000;

export function createAppUpdateActions(store: StateAdapter, host: AppUpdateHost, options: AppUpdateActionOptions = {}) {
  const latestCheckTimeoutMs = options.latestCheckTimeoutMs ?? LATEST_CHECK_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  // 定时检查发现的同一个版本只提示一次。
  let announcedReleaseTag = "";
  // 弹窗里的信息是什么时候查到的。
  let checkedAt = Number.NEGATIVE_INFINITY;
  // 正在进行的确认：打开窗口时的刷新和紧接着点的“立即更新”共用一次请求。
  let latestCheck: Promise<AppUpdateInfo | null> | null = null;
  // 为哪个版本补查过弹窗信息，同一个版本只补一次。
  let catchUpVersion = "";

  const toast: StudioState["pushToast"] = (...args) => store.getState().pushToast(...args);

  function applyStatus(raw: unknown) {
    const status = normalizeAppUpdateStatus(raw);
    const previous = store.getState().appUpdateStatus;
    store.setState({ appUpdateStatus: status });
    if (status.phase === "ready" && previous.phase === "downloading" && !store.getState().appUpdateModalOpen) {
      toast(`v${status.version} 已下载完成`, "success", 0, {
        label: "立即安装",
        onClick: openModal,
      });
    }
    // 后端在下的版本比弹窗里的新：确认超时后结果才回来，后端已经换了版本。补查一次让弹窗跟上。
    const shown = store.getState().appUpdate;
    if (shown && status.version && status.version !== catchUpVersion && compareAppVersions(status.version, shown.latestVersion) > 0) {
      catchUpVersion = status.version;
      void fetchLatest().then((latest) => (latest ? adoptLatest(latest) : false));
    }
  }

  async function refreshStatus() {
    const status = await host.getAppUpdateStatus().catch(() => null);
    if (status) applyStatus(status);
  }

  // 再查一次最新版本，按手动检查算：不受分批推送和“跳过此版本”限制。
  // 只认签名清单给的结果：GitHub 接口查到的版本不能在应用里安装，后端也不会因此
  // 换掉要下载的版本。查不到、超时或者不是清单给的结果都返回 null，调用方按手上的版本继续。
  function fetchLatest(): Promise<AppUpdateInfo | null> {
    if (!latestCheck) {
      const check = host
        .checkForAppUpdateManually()
        .then((raw) => {
          const info = normalizeAppUpdateInfo(raw);
          return info?.source === "manifest" ? info : null;
        })
        .catch(() => null);
      latestCheck = withTimeout(check, latestCheckTimeoutMs).finally(() => {
        latestCheck = null;
      });
    }
    return latestCheck;
  }

  function checkedRecently(): boolean {
    return now() - checkedAt < LATEST_FRESH_MS;
  }

  // 后端下载途中不换版本：先停掉，再查一次让它记住最新版本，然后重新开始。
  // 再查失败时后端记着的还是旧版本，重新开始就接着下旧的，已下的部分会续上。
  async function restartDownload() {
    await host.cancelAppUpdate().catch(() => null);
    await host.checkForAppUpdateManually().catch(() => null);
    try {
      applyStatus(await host.startAppUpdate());
    } catch {
      await refreshStatus();
    }
  }

  // 把弹窗换成刚确认到的结果，打开窗口、立即更新、立即安装三处共用：版本变新了提示一句，
  // 旧版本还在下载就停掉、改下最新的。返回 false 表示不该接着下载或安装：
  // 已经是最新版本，或者最新版本只能去下载页更新。
  async function adoptLatest(latest: AppUpdateInfo): Promise<boolean> {
    const shown = store.getState().appUpdate;
    checkedAt = now();
    if (!latest.hasUpdate) {
      store.setState({ appUpdate: latest, appUpdateModalOpen: false });
      toast(`已是最新版本 v${latest.currentVersion}`, "success");
      return false;
    }
    store.setState({ appUpdate: latest });
    if (shown && compareAppVersions(latest.latestVersion, shown.latestVersion) > 0) {
      announcedReleaseTag = latest.releaseTag;
      toast(`有更新的 v${latest.latestVersion}，已改为更新到这个版本`, "info");
    }
    if (!latest.canInstall) return false;
    const status = store.getState().appUpdateStatus;
    if (status.phase === "downloading" && compareAppVersions(latest.latestVersion, status.version) > 0) {
      await restartDownload();
    }
    return true;
  }

  // 从提示条或设置里打开时，手上的信息可能是一个多小时前查的：先照它打开，
  // 同时在后台再确认一次，免得照着旧版本更新完又要再更新一次。
  function openModal() {
    if (!store.getState().appUpdate) return;
    store.setState({ appUpdateModalOpen: true });
    if (!checkedRecently()) void refreshOpenModal();
  }

  async function refreshOpenModal() {
    const latest = await fetchLatest();
    if (!latest || !store.getState().appUpdateModalOpen) return;
    await refreshStatus();
    if (store.getState().appUpdateStatus.phase === "installing") return;
    await adoptLatest(latest);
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
    if (!manual && !info.required && info.releaseTag === state.ignoredReleaseTag) {
      return { info, shown: false };
    }
    const status = state.appUpdateStatus;
    // 正在下载或安装其他版本时不打断；只有查到的版本比正在下载的新，才停掉旧的、改下新的。
    if (isAppUpdateBusy(status) && status.version !== info.latestVersion) {
      const newer = status.phase === "downloading" && info.source === "manifest" && info.canInstall
        && compareAppVersions(info.latestVersion, status.version) > 0;
      if (!newer) return { info, shown: false };
      checkedAt = now();
      announcedReleaseTag = info.releaseTag;
      store.setState({ appUpdate: info });
      await restartDownload();
      toast(`有更新的 v${info.latestVersion}，已改为下载这个版本`, "info");
      if (manual) store.setState({ appUpdateModalOpen: true });
      return { info, shown: manual };
    }
    checkedAt = now();
    if (mode === "periodic") {
      store.setState({ appUpdate: info });
      if (announcedReleaseTag !== info.releaseTag && !store.getState().appUpdateModalOpen) {
        announcedReleaseTag = info.releaseTag;
        toast(`发现新版本 v${info.latestVersion}`, "info", 0, {
          label: "查看",
          onClick: openModal,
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
    openAppUpdateModal: openModal,

    async startAppUpdate() {
      store.setState({ appUpdatePreparing: true });
      try {
        // 弹窗里的版本可能是一会儿之前查到的：先确认最新版本，这期间又发了新版就直接下
        // 最新的，不用连着更新两次。确认不了就按手上的版本下载。
        const latest = checkedRecently() ? null : await fetchLatest();
        // 确认期间把窗口关了（取消、跳过此版本）：当作这次不更新。
        if (!store.getState().appUpdateModalOpen) return;
        if (latest && !(await adoptLatest(latest))) return;
        applyStatus(await host.startAppUpdate());
      } catch (error) {
        toast(`无法开始下载：${errorMessage(error)}`, "error");
        await refreshStatus();
      } finally {
        store.setState({ appUpdatePreparing: false });
      }
    },

    async cancelAppUpdate() {
      const status = await host.cancelAppUpdate().catch(() => null);
      if (status) applyStatus(status);
    },

    async installAppUpdate() {
      store.setState({ appUpdatePreparing: true });
      try {
        // 装之前也确认一次：下好的包已经不是最新版本时后端会把它丢掉，这里改下最新的，
        // 下完再装。确认不了就装手上这个。
        const latest = checkedRecently() ? null : await fetchLatest();
        // 确认期间点了“稍后”：不能再自己装上、重启应用。
        if (!store.getState().appUpdateModalOpen) return;
        if (latest) {
          await refreshStatus();
          if (!(await adoptLatest(latest))) return;
          if (store.getState().appUpdateStatus.phase !== "ready") {
            applyStatus(await host.startAppUpdate());
            return;
          }
        }
      } catch (error) {
        toast(`无法开始下载：${errorMessage(error)}`, "error");
        await refreshStatus();
        return;
      } finally {
        store.setState({ appUpdatePreparing: false });
      }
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

// 等不到结果就当没查到（null）；原来的请求照样跑完，只是不再等它。
function withTimeout<T>(promise: Promise<T | null>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error && error.message) return error.message;
  return String(error ?? "未知错误");
}
