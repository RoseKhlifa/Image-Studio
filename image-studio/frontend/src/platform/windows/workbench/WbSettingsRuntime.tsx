import { useState } from "react";
import { Cpu, Globe, RefreshCw, ShieldCheck } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { scheduleCompatibilityExport } from "../../../lib/compatState";
import type { StudioState } from "../../../state/studioStore.types";
import type { KernelRuntimeMode, ProxyMode } from "../../../types/domain";
import { DEFAULT_AUTO_RETRY_COUNT, MAX_AUTO_RETRY_COUNT } from "../../../../../../shared/kernel/requestModel.js";
import { SettingCard, SettingSelect, SettingsGroup, SettingsPage, SettingSwitch, type SettingSelectOption } from "./WbSettingsKit";

const KERNEL_OPTIONS: ReadonlyArray<SettingSelectOption<KernelRuntimeMode>> = [
  { value: "auto", label: "自动（按运行环境选择）" },
  { value: "local", label: "本地内核（Go / Wails）" },
  { value: "remote", label: "共享远程内核" },
];

const PROXY_OPTIONS: ReadonlyArray<SettingSelectOption<ProxyMode>> = [
  { value: "none", label: "不使用" },
  { value: "system", label: "系统配置" },
  { value: "custom", label: "自定义" },
];

// 运行与网络：内核、代理、自动重试和流式预览保护。
export function WbSettingsRuntime({ hidden }: { hidden?: boolean }) {
  const { kernelRuntimeMode, proxyMode, proxyURL, autoRetryEnabled, autoRetryCount, protectStreamPreview } = useStudioFields([
    "kernelRuntimeMode", "proxyMode", "proxyURL", "autoRetryEnabled", "autoRetryCount", "protectStreamPreview",
  ]);
  // 次数输入框编辑中的草稿；失焦或回车才写回 store。
  const [retryDraft, setRetryDraft] = useState<string | null>(null);

  // 这几项会进兼容导出，和旧设置面板一样：先写 store，再带着新状态排导出。
  function setExportedField<Key extends "autoRetryEnabled" | "autoRetryCount" | "protectStreamPreview">(
    key: Key,
    value: StudioState[Key],
    toast: string,
  ) {
    const state = useStudioStore.getState();
    state.setField(key, value);
    scheduleCompatibilityExport(useStudioStore.getState());
    state.pushToast(toast, "success");
  }

  function commitRetryCount() {
    const text = retryDraft;
    setRetryDraft(null);
    if (text === null) return;
    const parsed = Number.parseInt(text, 10);
    if (!Number.isFinite(parsed)) return;
    const next = Math.min(MAX_AUTO_RETRY_COUNT, Math.max(1, parsed));
    if (next === autoRetryCount) return;
    setExportedField("autoRetryCount", next, `自动重试次数已设为 ${next} 次`);
  }

  return (
    <SettingsPage hidden={hidden}>
      <SettingsGroup>
        <SettingCard
          icon={<Cpu />}
          title="请求内核"
          description="桌面版默认走本地内核；切到共享远程内核可以核对和 Android / Worker 的请求是否一致"
        >
          <SettingSelect
            label="请求内核"
            value={kernelRuntimeMode}
            options={KERNEL_OPTIONS}
            onChange={(value) => useStudioStore.getState().setField("kernelRuntimeMode", value)}
          />
        </SettingCard>

        <SettingCard icon={<Globe />} title="代理服务器" description="生图、优化和反推的请求都走这里，默认使用系统配置">
          <SettingSelect
            label="代理服务器"
            value={proxyMode}
            options={PROXY_OPTIONS}
            onChange={(value) => useStudioStore.getState().setProxyConfig(value)}
          />
        </SettingCard>

        {proxyMode === "custom" ? (
          <SettingCard indent title="代理地址" description="支持 http:// 和 https://">
            <input
              className="wb-input wb-num"
              aria-label="代理地址"
              placeholder="http://127.0.0.1:7890"
              spellCheck={false}
              value={proxyURL}
              onChange={(event) => useStudioStore.getState().setProxyConfig("custom", event.target.value)}
            />
          </SettingCard>
        ) : null}

        <SettingCard
          icon={<RefreshCw />}
          title="失败自动重试"
          description={`403 / 502 / 503 / 504 / 524 和可重试的网络抖动会自动重发，次数不含第一次请求（默认 ${DEFAULT_AUTO_RETRY_COUNT} 次）`}
        >
          <input
            className="wb-input is-short"
            aria-label="自动重试次数"
            inputMode="numeric"
            disabled={!autoRetryEnabled}
            value={retryDraft ?? String(autoRetryCount)}
            onChange={(event) => setRetryDraft(event.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
            onBlur={commitRetryCount}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              commitRetryCount();
            }}
          />
          <span className="wb-hint">次</span>
          <SettingSwitch
            label="失败自动重试"
            checked={autoRetryEnabled}
            onChange={(next) => setExportedField("autoRetryEnabled", next, next ? "已开启自动重试" : "已关闭自动重试")}
          />
        </SettingCard>

        <SettingCard
          icon={<ShieldCheck />}
          title="流式预览保护"
          description="高并发或大尺寸任务会自动关掉流式预览，先保证最终图完整；关掉后严格按设置的预览帧数请求"
        >
          <SettingSwitch
            label="流式预览保护"
            checked={protectStreamPreview}
            onChange={(next) => setExportedField("protectStreamPreview", next, next ? "已开启流式预览保护" : "已关闭流式预览保护")}
          />
        </SettingCard>
      </SettingsGroup>
    </SettingsPage>
  );
}
