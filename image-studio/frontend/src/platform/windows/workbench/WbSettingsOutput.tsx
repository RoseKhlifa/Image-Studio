import { useEffect, useState } from "react";
import { Download, FileText, FolderOpen, Tags, Trash2 } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { scheduleCompatibilityExport } from "../../../lib/compatState";
import { rememberTrustedOutputRoot } from "../../../lib/storage";
import { platformOutputRootLabel } from "../../../platform";
import { openOutputLocationForPlatform } from "../../../platform/android/bridge";
import { ChooseOutputDir, GetOutputDir, OpenOutputDir, SetOutputDir } from "../../../platform/runtime/host";
import { SettingCard, SettingsGroup, SettingsPage, SettingSwitch } from "./WbSettingsKit";

// 输出与缓存：保存位置、保存提示、日志和退出清理。
export function WbSettingsOutput({ hidden }: { hidden?: boolean }) {
  const { savePromptSuppressed, keepLogs, cleanupPreviewCacheOnExit, embedImageParams } = useStudioFields([
    "savePromptSuppressed", "keepLogs", "cleanupPreviewCacheOnExit", "embedImageParams",
  ]);
  const [outputDir, setOutputDir] = useState("");

  useEffect(() => {
    let alive = true;
    GetOutputDir().then((dir) => {
      if (alive) setOutputDir(dir);
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  async function chooseOutputDir() {
    const pushToast = useStudioStore.getState().pushToast;
    try {
      const chosen = await ChooseOutputDir();
      if (!chosen) return;
      try { localStorage.setItem("gptcodex.outputDir", chosen); } catch {}
      rememberTrustedOutputRoot(chosen);
      setOutputDir(chosen);
      scheduleCompatibilityExport(useStudioStore.getState());
      pushToast(`输出目录已切换:${chosen}`, "success");
    } catch (error: any) {
      pushToast(`切换失败:${error?.message ?? error}`, "error", 5000);
    }
  }

  async function resetOutputDir() {
    const pushToast = useStudioStore.getState().pushToast;
    try {
      await SetOutputDir("");
      try { localStorage.removeItem("gptcodex.outputDir"); } catch {}
      const fallback = await GetOutputDir();
      rememberTrustedOutputRoot(fallback);
      setOutputDir(fallback);
      scheduleCompatibilityExport(useStudioStore.getState());
      pushToast("已恢复默认输出目录", "success");
    } catch (error: any) {
      pushToast(`重置失败:${error?.message ?? error}`, "error", 5000);
    }
  }

  function openOutputDir() {
    const pushToast = useStudioStore.getState().pushToast;
    openOutputLocationForPlatform(OpenOutputDir).catch((error) => pushToast(error?.message ?? "无法打开保存位置", "warn"));
  }

  function setSavePrompt(ask: boolean) {
    const state = useStudioStore.getState();
    state.setSavePromptSuppressed(!ask);
    scheduleCompatibilityExport(useStudioStore.getState());
    state.pushToast(ask ? "已开启生成后保存提示" : "已关闭生成后保存提示", "success");
  }

  function updateEmbedImageParams(value: boolean) {
    const state = useStudioStore.getState();
    state.setEmbedImageParams(value);
    scheduleCompatibilityExport(useStudioStore.getState());
    state.pushToast(value ? "已开启写入生成参数" : "已关闭写入生成参数", "success");
  }

  async function updateKeepLogs(value: boolean) {
    const state = useStudioStore.getState();
    await state.setKeepLogs(value);
    state.pushToast(value ? "已开启日志保留" : "已关闭日志保留，退出应用后会自动清理 log", "success");
  }

  async function updateCleanupPreviewCache(value: boolean) {
    const state = useStudioStore.getState();
    await state.setCleanupPreviewCacheOnExit(value);
    state.pushToast(value ? "已开启退出时清理预览缓存" : "已关闭退出时清理预览缓存", "success");
  }

  return (
    <SettingsPage hidden={hidden}>
      <SettingsGroup>
        <SettingCard icon={<FolderOpen />} title="输出文件夹" mono description={outputDir || "..."}>
          <button type="button" className="wb-btn is-sm" onClick={() => void chooseOutputDir()}>更改</button>
          <button type="button" className="wb-btn is-sm" onClick={openOutputDir}>打开</button>
          <button
            type="button"
            className="wb-btn is-sm"
            data-tip={`清除自定义路径|回到 ${platformOutputRootLabel()}/images`}
            onClick={() => void resetOutputDir()}
          >
            默认
          </button>
        </SettingCard>

        <SettingCard icon={<Download />} title="生成后保存提示" description="生成完成后问一次要不要另存到别处">
          <SettingSwitch label="生成后保存提示" checked={!savePromptSuppressed} onChange={setSavePrompt} />
        </SettingCard>

        <SettingCard
          icon={<Tags />}
          title="保存图片时写入生成参数"
          description="把提示词、模型、尺寸、质量、种子写进 PNG 图片里，拖回应用时可以一键还原参数；不含 API Key 和上游地址。"
        >
          <SettingSwitch
            label="保存图片时写入生成参数"
            checked={embedImageParams}
            onChange={updateEmbedImageParams}
          />
        </SettingCard>

        <SettingCard icon={<FileText />} title="保留日志" description="关掉后当前会话仍能看原始响应，退出应用时清理输出目录里的 log">
          <SettingSwitch label="保留日志" checked={keepLogs} onChange={(next) => void updateKeepLogs(next)} />
        </SettingCard>

        <SettingCard
          icon={<Trash2 />}
          title="退出时清理预览缓存"
          description="开启后退出时删掉可重建的预览图和缩略图，源图、结果图和历史记录不动"
        >
          <SettingSwitch
            label="退出时清理预览缓存"
            checked={cleanupPreviewCacheOnExit}
            onChange={(next) => void updateCleanupPreviewCache(next)}
          />
        </SettingCard>
      </SettingsGroup>
    </SettingsPage>
  );
}
