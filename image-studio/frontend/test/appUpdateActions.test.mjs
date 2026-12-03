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

test("a check does not replace an update that is downloading", async () => {
  const store = createStore({
    appUpdate: update(),
    appUpdateStatus: { ...IDLE_APP_UPDATE_STATUS, phase: "downloading", version: "1.4.0", total: 100 },
  });
  const host = createHost({
    checkForAppUpdate: async () => update({ latestVersion: "1.4.1", releaseTag: "v1.4.1" }),
  });
  host.status = { phase: "downloading", version: "1.4.0", received: 50, total: 100 };
  const result = await createAppUpdateActions(store, host).checkForAppUpdates("startup");
  assert.equal(result.shown, false);
  assert.equal(store.getState().appUpdate.latestVersion, "1.4.0");
  assert.equal(store.getState().appUpdateStatus.received, 50);
});

test("status events update progress and announce a finished download", async () => {
  const store = createStore();
  const host = createHost();
  const actions = createAppUpdateActions(store, host);
  const off = actions.watchAppUpdateStatus();
  await actions.startAppUpdate();
  assert.equal(store.getState().appUpdateStatus.phase, "downloading");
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

  const closed = createStore();
  await createAppUpdateActions(closed, host).installAppUpdate();
  assert.deepEqual(closed.toasts.map(({ text, kind }) => [text, kind]), [["已取消：安装更新需要管理员权限", "error"]]);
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
