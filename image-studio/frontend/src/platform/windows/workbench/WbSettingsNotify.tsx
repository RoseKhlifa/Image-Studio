import { Bell, Volume2 } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { importCompletionSoundFile } from "../../../lib/completionSound";
import type { CompletionSoundMode, SystemNotificationPermissionState } from "../../../types/domain";
import { SettingCard, SettingSelect, SettingsGroup, SettingsPage, SettingSwitch, type SettingSelectOption } from "./WbSettingsKit";

function permissionLabel(permission: SystemNotificationPermissionState): string {
  if (permission === "granted") return "已允许";
  if (permission === "denied") return "已拒绝";
  if (permission === "unsupported") return "当前平台不支持";
  return "尚未授权";
}

// 打开系统文件选择器挑一个音频文件，导入成功后自动切到自定义提示音。
function chooseCompletionSoundFile() {
  if (typeof document === "undefined") return;
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "audio/*,.mp3,.wav,.ogg,.m4a,.aac,.webm";
  input.style.position = "fixed";
  input.style.left = "-9999px";
  document.body.appendChild(input);
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    void (async () => {
      const state = useStudioStore.getState();
      try {
        const imported = await importCompletionSoundFile(file);
        state.setCompletionSoundCustom(imported);
        state.pushToast(`已设置自定义提示音: ${imported.name}`, "success");
      } catch (error: any) {
        state.pushToast(error?.message ?? "导入提示音失败", "error", 5000);
      }
    })();
  }, { once: true });
  input.click();
}

const SOUND_OPTIONS: ReadonlyArray<SettingSelectOption<CompletionSoundMode>> = [
  { value: "default", label: "内置提示音" },
  { value: "custom", label: "自定义音频…" },
];

// 通知与提示：完成提示音和系统通知权限。
export function WbSettingsNotify({ hidden }: { hidden?: boolean }) {
  const { completionSound, completionNotification, completionNotificationPermission } = useStudioFields([
    "completionSound", "completionNotification", "completionNotificationPermission",
  ]);

  function setSoundEnabled(value: boolean) {
    const state = useStudioStore.getState();
    state.setCompletionSoundEnabled(value);
    state.pushToast(value ? "已开启完成提示音" : "已关闭完成提示音", "success");
  }

  function setSoundMode(mode: CompletionSoundMode) {
    const state = useStudioStore.getState();
    if (mode === "custom") {
      // 还没导入过音频时先让用户选文件，导入成功才会切过去。
      if (!completionSound.customDataURL) {
        chooseCompletionSoundFile();
        return;
      }
      state.setCompletionSoundMode("custom");
      state.pushToast("已切换到自定义提示音", "success");
      return;
    }
    state.setCompletionSoundMode("default");
    state.pushToast("已切换到默认提示音", "success");
  }

  function resetSound() {
    const state = useStudioStore.getState();
    state.resetCompletionSoundCustom();
    state.pushToast("已恢复默认提示音", "success");
  }

  async function updateNotificationEnabled(value: boolean) {
    const state = useStudioStore.getState();
    const permission = await state.setCompletionNotificationEnabled(value);
    if (!value) {
      state.pushToast("已关闭系统通知", "success");
      return;
    }
    if (permission === "granted") {
      state.pushToast("已开启系统通知", "success");
      return;
    }
    if (permission === "unsupported") {
      state.pushToast("当前平台不支持系统通知", "warn", 5000);
      return;
    }
    if (permission === "denied") {
      state.pushToast("系统通知权限已被拒绝，请在系统设置中允许后重试", "warn", 6000);
      return;
    }
    state.pushToast("请先允许系统通知权限", "warn");
  }

  async function askNotificationPermission() {
    const state = useStudioStore.getState();
    const permission = await state.requestCompletionNotificationPermission();
    if (permission === "granted") {
      state.pushToast("系统通知权限已授权", "success");
    } else if (permission === "denied") {
      state.pushToast("系统通知权限已被拒绝，请在系统设置中允许后重试", "warn", 6000);
    } else if (permission === "unsupported") {
      state.pushToast("当前平台不支持系统通知", "warn", 5000);
    } else {
      state.pushToast("系统通知权限仍未授权", "warn");
    }
  }

  return (
    <SettingsPage hidden={hidden}>
      <SettingsGroup>
        <SettingCard icon={<Volume2 />} title="任务提示音" description="整批完成或第一次失败时播放，主动取消不播放">
          <button
            type="button"
            className="wb-btn is-sm"
            onClick={() => void useStudioStore.getState().previewCompletionSound()}
          >
            试听
          </button>
          <SettingSelect label="提示音" width={140} value={completionSound.mode} options={SOUND_OPTIONS} onChange={setSoundMode} />
          <SettingSwitch label="任务提示音" checked={completionSound.enabled} onChange={setSoundEnabled} />
        </SettingCard>

        {/* Always shown: importing needs a button click (a file picker opened from
            a select change can be blocked for lacking a user gesture). */}
        <SettingCard indent title="自定义音频" mono description={completionSound.customName || "还没有导入音频"}>
          <button type="button" className="wb-btn is-sm" onClick={chooseCompletionSoundFile}>
            {completionSound.customDataURL ? "更换" : "导入音频"}
          </button>
          <button type="button" className="wb-btn is-sm" disabled={!completionSound.customDataURL} onClick={resetSound}>恢复默认</button>
        </SettingCard>

        <SettingCard
          icon={<Bell />}
          title="系统通知"
          description={`整批任务全部完成、且窗口不在前台时发一条系统通知 · 当前权限：${permissionLabel(completionNotificationPermission)}`}
        >
          <button type="button" className="wb-btn is-sm" onClick={() => void askNotificationPermission()}>
            {completionNotificationPermission === "granted" ? "重新检查权限" : "申请权限"}
          </button>
          <SettingSwitch
            label="系统通知"
            checked={completionNotification.enabled}
            onChange={(next) => void updateNotificationEnabled(next)}
          />
        </SettingCard>
      </SettingsGroup>
    </SettingsPage>
  );
}
