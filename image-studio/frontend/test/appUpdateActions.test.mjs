import assert from "node:assert/strict";
import test from "node:test";

const { createAppUpdateActions } = await import("../src/state/studioStore.appUpdate.ts");
const { IDLE_APP_UPDATE_STATUS } = await import("../src/lib/appUpdate.ts");

function update(overrides = {}) {
  return {
    currentVersion: "1.3.6",
    latestVersion: "1.4.0",
    releaseTag: "v1.4.0",
    releaseURL: "https://example.com/releases/v1.4.0",
    hasUpdate: true,
    source: "manifest",
    canInstall: true,
    ...overrides,
  };
}

function createStore(overrides = {}) {
  const toasts = [];
  let state = {
    autoCheckAppUpdates: true,
    appUpdateChecking: false,
    appUpdateStatus: { ...IDLE_APP_UPDATE_STATUS },
    appUpdate: null,
    appUpdateModalOpen: false,
    ignoredReleaseTag: "",
    pushToast: (text, kind = "info", ttl, action) => toasts.push({ text, kind, ttl, action }),
    ...overrides,
  };
  return {
    toasts,
    getState: () => state,
    setState: (patch) => {
      state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
    },
  };
}

function createHost(overrides = {}) {
  const host = {
    calls: [],
    listener: null,
    status: null,
    checkForAppUpdate: async () => {
      host.calls.push("check");
      return update();
    },
    checkForAppUpdateManually: async () => {
      host.calls.push("manual");
      return update();
    },
    startAppUpdate: async () => {
      host.calls.push("start");
      return { phase: "downloading", version: "1.4.0", received: 0, total: 100 };
    },
    cancelAppUpdate: async () => {
      host.calls.push("cancel");
      return { phase: "idle" };
    },
    getAppUpdateStatus: async () => host.status,
    installAppUpdate: async () => {
      host.calls.push("install");
    },
    consumeAppUpdateOutcome: async () => null,
    onAppUpdateStatus(callback) {
      host.listener = callback;
      return () => {
        host.listener = null;
      };
    },
    ...overrides,
  };
  return host;
}

test("the startup check opens the update dialog unless the version was skipped", async () => {
  const store = createStore();
  const actions = createAppUpdateActions(store, createHost());
  assert.equal((await actions.checkForAppUpdates("startup")).shown, true);
  assert.equal(store.getState().appUpdateModalOpen, true);
  assert.equal(store.getState().appUpdate.latestVersion, "1.4.0");

  const skipped = createStore({ ignoredReleaseTag: "v1.4.0" });
  assert.equal((await createAppUpdateActions(skipped, createHost()).checkForAppUpdates("startup")).shown, false);
  assert.equal(skipped.getState().appUpdateModalOpen, false);

  const required = createStore({ ignoredReleaseTag: "v1.4.0" });
  const requiredHost = createHost({ checkForAppUpdate: async () => update({ required: true }) });
  assert.equal((await createAppUpdateActions(required, requiredHost).checkForAppUpdates("startup")).shown, true);
});

test("turning automatic checks off leaves only manual checks", async () => {
  const store = createStore({ autoCheckAppUpdates: false, ignoredReleaseTag: "v1.4.0" });
  const host = createHost();
  const actions = createAppUpdateActions(store, host);
  await actions.checkForAppUpdates("startup");
  await actions.checkForAppUpdates("periodic");
  assert.deepEqual(host.calls, []);
  // A manual check also shows a version the user skipped.
  assert.equal((await actions.checkForAppUpdates("manual")).shown, true);
  assert.deepEqual(host.calls, ["manual"]);
});

test("manual checks report up-to-date results and failures", async () => {
  const store = createStore();
  const latest = createHost({ checkForAppUpdateManually: async () => update({ currentVersion: "1.4.0", hasUpdate: false }) });
  await createAppUpdateActions(store, latest).checkForAppUpdates("manual");
  assert.deepEqual(store.toasts.map(({ text, kind }) => [text, kind]), [["已是最新版本 v1.4.0", "success"]]);

  const failing = createStore();
  const broken = createHost({
    checkForAppUpdateManually: async () => {
      throw "更新清单签名无效";
    },
  });
  await createAppUpdateActions(failing, broken).checkForAppUpdates("manual");
  assert.equal(failing.getState().appUpdateChecking, false);
  assert.deepEqual(failing.toasts.map(({ text, kind }) => [text, kind]), [["检查更新失败：更新清单签名无效", "error"]]);
});

test("periodic checks announce a new version once without opening the dialog", async () => {
  const store = createStore();
  const actions = createAppUpdateActions(store, createHost());
  await actions.checkForAppUpdates("periodic");
  await actions.checkForAppUpdates("periodic");
  assert.equal(store.getState().appUpdateModalOpen, false);
  assert.equal(store.toasts.length, 1);
  assert.equal(store.toasts[0].text, "发现新版本 v1.4.0");
  store.toasts[0].action.onClick();
  assert.equal(store.getState().appUpdateModalOpen, true);
});

test("a check leaves a running download alone unless it finds a newer version", async () => {
  const store = createStore({
    appUpdate: update(),
    appUpdateStatus: { ...IDLE_APP_UPDATE_STATUS, phase: "downloading", version: "1.4.0", total: 100 },
  });
  const host = createHost({
    checkForAppUpdate: async () => {
      host.calls.push("check");
      return update({ latestVersion: "1.3.9", releaseTag: "v1.3.9" });
    },
  });
  host.status = { phase: "downloading", version: "1.4.0", received: 50, total: 100 };
  const result = await createAppUpdateActions(store, host).checkForAppUpdates("startup");
  assert.equal(result.shown, false);
  assert.equal(store.getState().appUpdate.latestVersion, "1.4.0");
  assert.equal(store.getState().appUpdateStatus.received, 50);
  assert.deepEqual(host.calls, ["check"]);
});

// 后端的模拟：下载途中不换版本，停下来以后才记住新查到的版本。
function backendHost(latest, overrides = {}) {
  const host = createHost({
    checkForAppUpdate: async () => {
      host.calls.push("check");
      return latest();
    },
    checkForAppUpdateManually: async () => {
      host.calls.push("manual");
      const info = latest();
      if (host.status?.phase !== "downloading") host.offer = info.latestVersion;
      return info;
    },
    cancelAppUpdate: async () => {
      host.calls.push("cancel");
      host.status = { phase: "idle" };
      return host.status;
    },
    startAppUpdate: async () => {
      host.calls.push("start");
      host.status = { phase: "downloading", version: host.offer, received: 0, total: 100 };
      return host.status;
    },
    ...overrides,
  });
  host.offer = "1.4.0";
  return host;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a newer version found during a download takes over the download", async () => {
  const store = createStore({ appUpdate: update() });
  const host = backendHost(() => update({ latestVersion: "1.4.1", releaseTag: "v1.4.1" }));
  host.status = { phase: "downloading", version: "1.4.0", received: 50, total: 100 };
  const result = await createAppUpdateActions(store, host).checkForAppUpdates("periodic");
  assert.equal(result.shown, false);
  assert.deepEqual(host.calls, ["check", "cancel", "manual", "start"]);
  assert.equal(store.getState().appUpdate.latestVersion, "1.4.1");
  assert.equal(store.getState().appUpdateStatus.version, "1.4.1");
  assert.deepEqual(store.toasts.map(({ text }) => text), ["有更新的 v1.4.1，已改为下载这个版本"]);

  // 手动检查遇到同样的情况会把窗口打开，看得到新版本的进度。
  const manualStore = createStore({ appUpdate: update() });
  const manualHost = backendHost(() => update({ latestVersion: "1.4.1", releaseTag: "v1.4.1" }));
  manualHost.status = { phase: "downloading", version: "1.4.0", received: 50, total: 100 };
  assert.equal((await createAppUpdateActions(manualStore, manualHost).checkForAppUpdates("manual")).shown, true);
  assert.equal(manualStore.getState().appUpdateModalOpen, true);
  assert.equal(manualStore.getState().appUpdateStatus.version, "1.4.1");
});

test("updating confirms the newest release first and goes straight to it", async () => {
  const store = createStore({ appUpdate: update(), appUpdateModalOpen: true });
  const host = backendHost(() => update({ latestVersion: "1.4.1", releaseTag: "v1.4.1" }));
  await createAppUpdateActions(store, host).startAppUpdate();
  assert.deepEqual(host.calls, ["manual", "start"]);
  assert.equal(store.getState().appUpdate.latestVersion, "1.4.1");
  assert.equal(store.getState().appUpdateStatus.version, "1.4.1");
  assert.equal(store.getState().appUpdatePreparing, false);
  assert.deepEqual(store.toasts.map(({ text, kind }) => [text, kind]), [["有更新的 v1.4.1，已改为更新到这个版本", "info"]]);
});

test("a failed, slow or GitHub-only confirmation still downloads the shown update", async () => {
  const answers = [
    async () => {
      throw new Error("offline");
    },
    () => new Promise(() => {}),
    async () => update({ latestVersion: "1.4.1", releaseTag: "v1.4.1", source: "github", canInstall: false }),
  ];
  for (const answer of answers) {
    const store = createStore({ appUpdate: update(), appUpdateModalOpen: true });
    const host = createHost({ checkForAppUpdateManually: answer });
    await createAppUpdateActions(store, host, { latestCheckTimeoutMs: 20 }).startAppUpdate();
    assert.deepEqual(host.calls, ["start"]);
    assert.equal(store.getState().appUpdate.latestVersion, "1.4.0");
    assert.equal(store.toasts.length, 0);
  }
});

test("a check from a moment ago is not repeated before updating", async () => {
  let time = 1_000;
  const store = createStore();
  const host = createHost();
  const actions = createAppUpdateActions(store, host, { now: () => time });
  await actions.checkForAppUpdates("startup");
  time += 30_000;
  await actions.startAppUpdate();
  assert.deepEqual(host.calls, ["check", "start"]);
});

test("updating stops when the newest release can't be installed in-app or there is nothing newer", async () => {
  const store = createStore({ appUpdate: update(), appUpdateModalOpen: true });
  const host = createHost({
    checkForAppUpdateManually: async () => {
      host.calls.push("manual");
      return update({ latestVersion: "1.4.1", releaseTag: "v1.4.1", canInstall: false, manualReason: "请前往下载页更新" });
    },
  });
  await createAppUpdateActions(store, host).startAppUpdate();
  assert.deepEqual(host.calls, ["manual"]);
  assert.equal(store.getState().appUpdate.latestVersion, "1.4.1");
  assert.equal(store.getState().appUpdate.canInstall, false);
  assert.equal(store.getState().appUpdateModalOpen, true);

  const current = createStore({ appUpdate: update(), appUpdateModalOpen: true });
  const currentHost = createHost({
    checkForAppUpdateManually: async () => {
      currentHost.calls.push("manual");
      return update({ currentVersion: "1.4.0", hasUpdate: false });
    },
  });
  await createAppUpdateActions(current, currentHost).startAppUpdate();
  assert.deepEqual(currentHost.calls, ["manual"]);
  assert.equal(current.getState().appUpdateModalOpen, false);
  assert.deepEqual(current.toasts.map(({ text }) => text), ["已是最新版本 v1.4.0"]);
});

test("installing an outdated package downloads the newest release instead", async () => {
  const store = createStore({ appUpdate: update(), appUpdateModalOpen: true });
  const host = backendHost(() => update({ latestVersion: "1.4.1", releaseTag: "v1.4.1" }), {
    checkForAppUpdateManually: async () => {
      host.calls.push("manual");
      // 后端查到不同的版本，扔掉下好的包回到空闲。
      host.status = { phase: "idle" };
      host.offer = "1.4.1";
      return update({ latestVersion: "1.4.1", releaseTag: "v1.4.1" });
    },
  });
  host.status = { phase: "ready", version: "1.4.0", received: 100, total: 100 };
  await createAppUpdateActions(store, host).installAppUpdate();
  assert.deepEqual(host.calls, ["manual", "start"]);
  assert.equal(store.getState().appUpdate.latestVersion, "1.4.1");
  assert.deepEqual(store.getState().appUpdateStatus, { phase: "downloading", version: "1.4.1", received: 0, total: 100, error: "", detail: "" });

  // 下好的包还是最新的就直接装。
  const fresh = createStore({ appUpdate: update(), appUpdateModalOpen: true });
  const freshHost = createHost();
  freshHost.status = { phase: "ready", version: "1.4.0", received: 100, total: 100 };
  await createAppUpdateActions(fresh, freshHost).installAppUpdate();
  assert.deepEqual(freshHost.calls, ["manual", "install"]);
});

test("reopening the dialog later shows the newest release and moves a running download to it", async () => {
  let time = 0;
  let latest = update();
  const store = createStore();
  const host = backendHost(() => latest);
  const actions = createAppUpdateActions(store, host, { now: () => time });
  await actions.checkForAppUpdates("periodic");
  // 打开窗口点“立即更新”，再点“后台下载”收起。
  store.setState({ appUpdateModalOpen: true });
  await actions.startAppUpdate();
  store.setState({ appUpdateModalOpen: false });
  assert.equal(store.getState().appUpdateStatus.version, "1.4.0");

  latest = update({ latestVersion: "1.4.1", releaseTag: "v1.4.1" });
  time += 2 * 60 * 60 * 1000;
  host.calls.length = 0;
  store.toasts[0].action.onClick();
  // 先照手上的信息打开，确认完再换。
  assert.equal(store.getState().appUpdateModalOpen, true);
  assert.equal(store.getState().appUpdate.latestVersion, "1.4.0");
  await flush();
  assert.deepEqual(host.calls, ["manual", "cancel", "manual", "start"]);
  assert.equal(store.getState().appUpdate.latestVersion, "1.4.1");
  assert.equal(store.getState().appUpdateStatus.version, "1.4.1");
});

test("progress for a newer version than the dialog shows pulls in that version once", async () => {
  const store = createStore({ appUpdate: update(), appUpdateModalOpen: true });
  const host = createHost({
    checkForAppUpdateManually: async () => {
      host.calls.push("manual");
      return update({ latestVersion: "1.4.1", releaseTag: "v1.4.1" });
    },
  });
  const actions = createAppUpdateActions(store, host);
  actions.applyStatus({ phase: "downloading", version: "1.4.1", received: 10, total: 100 });
  actions.applyStatus({ phase: "downloading", version: "1.4.1", received: 20, total: 100 });
  await flush();
  assert.deepEqual(host.calls, ["manual"]);
  assert.equal(store.getState().appUpdate.latestVersion, "1.4.1");
});

test("status events update progress and announce a finished download", async () => {
  const store = createStore({ appUpdateModalOpen: true });
  const host = createHost();
  const actions = createAppUpdateActions(store, host);
  const off = actions.watchAppUpdateStatus();
  await actions.startAppUpdate();
  assert.equal(store.getState().appUpdateStatus.phase, "downloading");
  // 点“后台下载”收起窗口。
  store.setState({ appUpdateModalOpen: false });
  host.listener({ phase: "downloading", version: "1.4.0", received: 60, total: 100 });
  assert.equal(store.getState().appUpdateStatus.received, 60);
  host.listener({ phase: "ready", version: "1.4.0", received: 100, total: 100 });
  assert.equal(store.toasts.length, 1);
  assert.equal(store.toasts[0].text, "v1.4.0 已下载完成");
  store.toasts[0].action.onClick();
  assert.equal(store.getState().appUpdateModalOpen, true);
  off();
  assert.equal(host.listener, null);
});

test("a failed install shows the backend status and only toasts when the dialog is closed", async () => {
  const host = createHost({
    installAppUpdate: async () => {
      throw "已取消：安装更新需要管理员权限";
    },
  });
  host.status = { phase: "ready", version: "1.4.0", received: 100, total: 100, error: "已取消：安装更新需要管理员权限" };

  const open = createStore({ appUpdateModalOpen: true });
  await createAppUpdateActions(open, host).installAppUpdate();
  assert.equal(open.getState().appUpdateStatus.error, "已取消：安装更新需要管理员权限");
  assert.equal(open.toasts.length, 0);

  // 安装途中窗口被收起来了。
  const closed = createStore({ appUpdateModalOpen: true });
  const closingHost = createHost({
    installAppUpdate: async () => {
      closed.setState({ appUpdateModalOpen: false });
      throw "已取消：安装更新需要管理员权限";
    },
  });
  closingHost.status = host.status;
  await createAppUpdateActions(closed, closingHost).installAppUpdate();
  assert.deepEqual(closed.toasts.map(({ text, kind }) => [text, kind]), [["已取消：安装更新需要管理员权限", "error"]]);
});

test("closing the dialog while the newest release is being confirmed cancels the update", async () => {
  for (const action of ["startAppUpdate", "installAppUpdate"]) {
    const store = createStore({ appUpdate: update(), appUpdateModalOpen: true });
    const host = createHost({
      checkForAppUpdateManually: async () => {
        host.calls.push("manual");
        // 确认还没回来，用户点了取消 / 稍后。
        store.setState({ appUpdateModalOpen: false });
        return update();
      },
    });
    host.status = { phase: action === "installAppUpdate" ? "ready" : "idle", version: "1.4.0", received: 100, total: 100 };
    await createAppUpdateActions(store, host)[action]();
    assert.deepEqual(host.calls, ["manual"], action);
    assert.equal(store.getState().appUpdatePreparing, false);
  }
});

test("the outcome of the last update is reported after a restart", async () => {
  const store = createStore();
  const host = createHost({
    consumeAppUpdateOutcome: async () => ({ result: "updated", fromVersion: "1.3.6", toVersion: "1.4.0", currentVersion: "1.4.0" }),
  });
  await createAppUpdateActions(store, host).reportAppUpdateOutcome();
  assert.deepEqual(store.toasts.map(({ text, kind }) => [text, kind]), [["已更新到 v1.4.0", "success"]]);

  const quiet = createStore();
  await createAppUpdateActions(quiet, createHost()).reportAppUpdateOutcome();
  assert.equal(quiet.toasts.length, 0);
});
