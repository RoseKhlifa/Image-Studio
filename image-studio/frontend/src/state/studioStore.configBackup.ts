import type { StudioState } from "./studioStore.types";
import type { ConfigBackupInfoLike, PickedConfigBackupLike } from "../platform/runtime/hostTypes.ts";
import { configSnapshotFingerprint, type CompatibilityExportInput } from "../lib/compatState.ts";
import {
  applyConfigBackup,
  createConfigBackup,
  describeConfigBackup,
  markConfigBackupRestored,
  normalizeConfigBackupInfo,
  parseConfigBackup,
  serializeConfigBackup,
  takeConfigBackupRestored,
  writeAutoBackupConfig,
  type ConfigBackupFile,
  type ConfigBackupState,
} from "../lib/configBackup.ts";

type StateAdapter = {
  getState: () => StudioState;
  setState: (patch: Partial<StudioState> | ((state: StudioState) => Partial<StudioState>)) => void;
};

// 配置备份用到的宿主接口；单独注入，方便测试替换。
export type ConfigBackupHost = {
  getInfo: () => Promise<ConfigBackupInfoLike | null>;
  write: (text: string) => Promise<string>;
  readOwn: () => Promise<string>;
  pick: () => Promise<PickedConfigBackupLike | null>;
  usePicked: () => Promise<void>;
  // Android 9 先选好备份文件放在哪里；取消时为 null，选的文件不能用时为 false。
  chooseFile: () => Promise<boolean | null>;
  confirm: (message: string) => boolean;
  // 恢复后重新加载页面，让各处从本地存储重新读取设置。
  reload: () => void;
  appVersion: string;
};

// 设置连续变化时合并成一次写入。
export const CONFIG_AUTO_BACKUP_DELAY_MS = 2000;

export function createConfigBackupActions(store: StateAdapter, host: ConfigBackupHost, autoBackupDelayMs = CONFIG_AUTO_BACKUP_DELAY_MS) {
  let started = false;
  // 上次写入的配置指纹；配置没变就不再写。
  let writtenFingerprint = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> | null = null;
  // 恢复时先写本地存储再重新加载页面；这期间内存里还是旧配置，不能再写备份。
  let restoring = false;

  const toast: StudioState["pushToast"] = (...args) => store.getState().pushToast(...args);

  function patch(next: Partial<ConfigBackupState>) {
    store.setState((state) => ({ configBackup: { ...state.configBackup, ...next } }));
  }

  function cancelTimer() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
  }

  async function settleWrites() {
    while (writing) await writing;
  }

  async function refreshInfo(): Promise<boolean> {
    const info = await host.getInfo().catch(() => null);
    if (!info) {
      patch({ available: false });
      return false;
    }
    patch({ available: true, ...normalizeConfigBackupInfo(info) });
    return true;
  }

  async function write(input: CompatibilityExportInput): Promise<string> {
    const fingerprint = configSnapshotFingerprint(input);
    const location = await host.write(serializeConfigBackup(createConfigBackup(input, host.appVersion)));
    writtenFingerprint = fingerprint;
    patch({ supported: true, location, lastWrittenAt: Date.now(), error: "" });
    return location;
  }

  function canAutoBackup(state: StudioState): boolean {
    const backup = state.configBackup;
    // 没有上游配置时不写：刚重装或清除数据后，不能用空配置盖掉之前的备份。
    return started && !restoring && state.autoBackupConfig && backup.available && backup.supported && state.profiles.length > 0;
  }

  async function flushAutoBackup(): Promise<void> {
    await settleWrites();
    const state = store.getState();
    if (!canAutoBackup(state) || configSnapshotFingerprint(state) === writtenFingerprint) return;
    writing = write(state).then(
      () => undefined,
      (error) => patch({ error: errorMessage(error) }),
    ).finally(() => {
      writing = null;
    });
    await writing;
  }

  function scheduleAutoBackup() {
    if (!canAutoBackup(store.getState())) return;
    cancelTimer();
    timer = setTimeout(() => {
      timer = null;
      void flushAutoBackup();
    }, autoBackupDelayMs);
  }

  // picked：文件是用户刚在选择器里选的，之后的备份写回这个文件。
  async function restoreFromText(text: string, picked: boolean): Promise<boolean> {
    if (restoring) return false;
    let backup: ConfigBackupFile;
    try {
      backup = parseConfigBackup(text);
    } catch (error) {
      toast(errorMessage(error), "error");
      return false;
    }
    const confirmed = host.confirm(
      `用这份备份替换当前的设置和上游配置？\n${describeConfigBackup(backup)}\nAPI Key 和历史记录不在备份里，恢复后需要重新填写 API Key。`,
    );
    if (!confirmed) return false;
    restoring = true;
    cancelTimer();
    try {
      applyConfigBackup(backup);
    } catch (error) {
      restoring = false;
      toast(errorMessage(error), "error");
      return false;
    }
    if (picked) await host.usePicked().catch(() => undefined);
    markConfigBackupRestored();
    host.reload();
    return true;
  }

  // 清除应用数据后还能读到这次安装写过的备份，直接提示恢复；重装后的旧备份要用户自己选。
  async function offerOwnBackup() {
    const text = await host.readOwn().catch(() => "");
    if (!text) return;
    let backup: ConfigBackupFile;
    try {
      backup = parseConfigBackup(text);
    } catch {
      return;
    }
    if (!Array.isArray(backup.config.profiles) || backup.config.profiles.length === 0) return;
    toast(`发现之前的配置备份（${describeConfigBackup(backup)}）`, "info", 0, {
      label: "恢复",
      onClick: () => void restoreFromText(text, false),
    });
  }

  return {
    scheduleAutoBackup,
    flushAutoBackup,

    // 启动后调用一次：读取备份状态，提示恢复结果或可以恢复的备份，然后开始自动备份。
    async start(): Promise<void> {
      if (started) return;
      started = true;
      if (!(await refreshInfo())) return;
      if (takeConfigBackupRestored()) {
        toast("已从备份恢复配置。API Key 不在备份里，请重新填写。", "success", 10000, {
          label: "去填写",
          onClick: () => store.getState().openUpstreamConfig("app"),
        });
      }
      if (store.getState().profiles.length === 0) {
        await offerOwnBackup();
        return;
      }
      await flushAutoBackup();
    },

    async backupConfigNow(): Promise<void> {
      const state = store.getState();
      if (state.configBackup.busy || restoring) return;
      if (state.profiles.length === 0) {
        toast("还没有上游配置，配置好后再备份", "warn");
        return;
      }
      cancelTimer();
      patch({ busy: "backup" });
      try {
        if (!state.configBackup.supported) {
          const chosen = await host.chooseFile();
          if (chosen === null) return;
          if (!chosen) {
            toast("无法使用所选的文件保存备份，请换一个位置再试", "warn");
            return;
          }
          await refreshInfo();
        }
        await settleWrites();
        const location = await write(store.getState());
        toast(`配置已备份到 ${location}`, "success");
      } catch (error) {
        const message = errorMessage(error);
        patch({ error: message });
        toast(`备份失败：${message}`, "error");
      } finally {
        patch({ busy: "" });
      }
    },

    // 打开系统文件选择器（定位到备份文件夹），确认后用选中的备份替换配置并重新加载。
    async restoreConfigBackup(): Promise<void> {
      if (store.getState().configBackup.busy || restoring) return;
      patch({ busy: "restore" });
      try {
        const picked = await host.pick();
        if (!picked) return;
        await restoreFromText(typeof picked.text === "string" ? picked.text : "", true);
      } catch (error) {
        toast(`无法读取备份：${errorMessage(error)}`, "error");
      } finally {
        if (!restoring) patch({ busy: "" });
      }
    },

    setAutoBackupConfig(enabled: boolean) {
      writeAutoBackupConfig(enabled);
      store.setState({ autoBackupConfig: enabled });
      if (enabled) scheduleAutoBackup();
      else cancelTimer();
    },
  };
}

function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error && error.message) return error.message;
  return String(error ?? "未知错误");
}
