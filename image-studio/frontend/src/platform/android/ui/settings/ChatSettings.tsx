import { useRef, useState, type ReactNode } from "react";
import {
  Archive, BellRing, Bot, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CloudUpload, Download, Eraser, FolderOpen,
  Github, History as HistoryIcon, Info, KeyRound, Minus, Music, Palette, Plus, RefreshCw, RotateCcw, ShieldCheck,
  SlidersHorizontal, Trash2, Wand2, type LucideIcon,
} from "lucide-react";
import logo from "../brand-icon.png";
import { Modal } from "../../../../components/common/Modal";
import { ReleaseHistoryModal } from "../../../../components/common/ReleaseHistoryModal";
import { AboutImageStudioModal } from "../../../../components/panel/AboutImageStudioModal";
import { scheduleCompatibilityExport } from "../../../../lib/compatState";
import { importCompletionSoundFile } from "../../../../lib/completionSound";
import { formatConfigBackupTime } from "../../../../lib/configBackup";
import { pickAIProfile, aiTextModelOf } from "../../../../lib/profiles";
import { appVersion } from "../../../../lib/version";
import { agentVerified } from "../../../../state/androidAgent";
import { useStudioStore } from "../../../../state/studioStore";
import { useStudioFields } from "../../../../state/useStudioFields";
import { requestUIConfirm } from "../../../../state/uiConfirm";
import { OpenExternalURL, canCheckForAppUpdates, canReadAppReleaseHistory } from "../../../runtime/host";
import { openExternalURLForPlatform } from "../../bridge";
import { openAgentSetup } from "../agent/AgentSetup";
import { openImageServiceSetup } from "../agent/ImageServiceSetup";
import { useChat } from "../contracts";
import { AppearanceSettings } from "../library/AppearanceSettings";
import { useSummary } from "../library/filters";
import "./settings.css";

const repo = "https://github.com/RoseKhlifa/Image-Studio";
type Detail = "提示音" | "本地历史" | "配置备份" | "外观" | "关于" | "版本历史";

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return <section className="isc-settings-group">
    {title && <h3>{title}</h3>}
    <div>{children}</div>
  </section>;
}

function Row({ icon: Icon, label, note, value, action, checked, disabled, danger, children }: {
  icon?: LucideIcon; label: string; note?: string; value?: ReactNode; action?: () => void;
  checked?: boolean; disabled?: boolean; danger?: boolean; children?: ReactNode;
}) {
  const toggle = checked !== undefined;
  const content = <>
    {Icon && <em className="isc-settings-icon" aria-hidden="true"><Icon size={17} strokeWidth={1.9} /></em>}
    <span>{label}{note && <small>{note}</small>}</span>
    {value && <span className="isc-settings-value">{value}</span>}
    {children}
    {toggle ? <i className="isc-settings-switch" /> : action && !danger && <ChevronRight size={17} />}
  </>;
  return action ? <button type="button" className="isc-settings-row" data-danger={danger}
    role={toggle ? "switch" : undefined} aria-checked={checked} disabled={disabled} onClick={action}>{content}</button>
    : <div className="isc-settings-row">{content}</div>;
}

function Advanced() {
  const [open, expand] = useState(false);
  const s = useStudioFields(["proxyMode", "proxyURL", "setProxyConfig", "kernelRuntimeMode", "setField"]);
  return <Group>
    <button type="button" className="isc-settings-row" aria-expanded={open} onClick={() => expand(!open)}>
      <em className="isc-settings-icon" aria-hidden="true"><SlidersHorizontal size={17} strokeWidth={1.9} /></em>
      <span>高级<small>代理服务器、内核执行</small></span>{open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
    </button>
    {open && <>
      <Row label="代理服务器">
        <div className="isc-settings-options">
          {(["none", "system", "custom"] as const).map(mode =>
            <button type="button" key={mode} aria-pressed={s.proxyMode === mode} onClick={() => s.setProxyConfig(mode)}>
              {{none:"不用", system:"系统", custom:"自定义"}[mode]}
            </button>)}
        </div>
      </Row>
      {s.proxyMode === "custom" && <input className="isc-settings-url" aria-label="代理地址" type="url"
        value={s.proxyURL} placeholder="http://127.0.0.1:7890" onChange={e => s.setProxyConfig("custom", e.currentTarget.value)} />}
      <Row label="内核执行">
        <div className="isc-settings-options">
          {(["auto", "remote"] as const).map(mode =>
            <button type="button" key={mode} aria-pressed={s.kernelRuntimeMode === mode}
              onClick={() => s.setField("kernelRuntimeMode", mode)}>{mode === "auto" ? "自动" : "远程"}</button>)}
        </div>
      </Row>
    </>}
  </Group>;
}

function Output() {
  const s = useStudioFields(["savePromptSuppressed", "setSavePromptSuppressed", "autoRetryEnabled", "autoRetryCount", "protectStreamPreview", "setField"]);
  const count = s.autoRetryCount;
  function toggle(key: "autoRetryEnabled" | "protectStreamPreview" | "savePromptSuppressed") {
    if (key === "savePromptSuppressed") s.setSavePromptSuppressed(!s[key]);
    else s.setField(key, !s[key]);
    scheduleCompatibilityExport(useStudioStore.getState());
  }
  return <Group title="出图">
    <Row icon={Download} label="生成后保存提示" note="画好后问一下要不要存到相册" checked={!s.savePromptSuppressed} action={() => toggle("savePromptSuppressed")} />
    <div className="isc-settings-retry">
      <Row icon={RotateCcw} label="失败自动重试" note="网络抖动或服务繁忙时自动再试" checked={s.autoRetryEnabled} action={() => toggle("autoRetryEnabled")} />
      {s.autoRetryEnabled && <div className="isc-settings-options">
        <button type="button" aria-label="减少重试次数" disabled={count <= 1}
          onClick={() => s.setField("autoRetryCount", Math.min(5, count - 1))}><Minus size={16} /></button>
        {count} 次
        <button type="button" aria-label="增加重试次数" disabled={count >= 5}
          onClick={() => s.setField("autoRetryCount", count + 1)}><Plus size={16} /></button>
      </div>}
    </div>
    <Row icon={ShieldCheck} label="流式预览保护" note="高并发或大尺寸时自动关闭预览，优先保最终图"
      checked={s.protectStreamPreview} action={() => toggle("protectStreamPreview")} />
    <Row icon={FolderOpen} label="保存位置" value="相册 › ImageStudio" />
  </Group>;
}

function report(error: unknown) {
  useStudioStore.getState().pushToast(error instanceof Error ? error.message : String(error), "error", 5000);
}

function Sound() {
  const input = useRef<HTMLInputElement>(null);
  const s = useStudioFields(["completionSound", "previewCompletionSound", "setCompletionSoundCustom", "resetCompletionSoundCustom", "setCompletionSoundMode"]);
  const sound = s.completionSound;
  return <>
    {sound.customDataURL && <Row label="使用自定义提示音" note={sound.customName} checked={sound.mode === "custom"}
      action={() => s.setCompletionSoundMode(sound.mode === "custom" ? "default" : "custom")} />}
    <Row label="试听" action={() => void s.previewCompletionSound().catch(report)} />
    <Row label="导入音频" action={() => input.current?.click()} />
    <input hidden type="file" ref={input} accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.webm" onChange={e => {
      const file = e.currentTarget.files?.[0];
      e.currentTarget.value = "";
      if (file) void importCompletionSoundFile(file).then(s.setCompletionSoundCustom).catch(report);
    }} />
    <Row label="恢复默认" disabled={!sound.customDataURL} action={s.resetCompletionSoundCustom} />
  </>;
}

function Backup() {
  const s = useStudioFields(["configBackup", "backupConfigNow", "restoreConfigBackup", "autoBackupConfig", "setAutoBackupConfig"]);
  const b = s.configBackup;
  return <>
    <Row label="上次备份" value={formatConfigBackupTime(b.lastWrittenAt) || "还没有备份"}
      note={b.error || (b.supported ? b.location : "首次备份时请选择保存位置")} />
    <Row label="立即备份" disabled={!!b.busy} action={() => void s.backupConfigNow()} />
    <Row label="从备份恢复" disabled={!!b.busy} action={() => void s.restoreConfigBackup()} />
    <Row label="自动备份" checked={s.autoBackupConfig} action={() => s.setAutoBackupConfig(!s.autoBackupConfig)} />
  </>;
}

function History() {
  const s = useStudioStore.getState();
  async function prune(days: number) {
    if (!await requestUIConfirm({ title: `清理 ${days} 天前的历史？`, message: "清理后无法撤销。", danger: true, confirmLabel: "清理" })) return;
    const count = await s.pruneHistoryOlderThanDays(days);
    s.pushToast(count ? `已清理 ${count} 条历史` : "没有需要清理的历史", "info");
  }
  return <>
    <Row label="导出" action={() => void s.exportHistory()} />
    <Row label="导入" action={() => void s.importHistory()} />
    {[3, 7].map(days => <Row key={days} label={`清理 ${days} 天前`} action={() => void prune(days).catch(report)} />)}
  </>;
}

async function clear(history: boolean) {
  const label = history ? "清空历史" : "清除 API Key";
  if (!await requestUIConfirm({ title: label + "？", confirmLabel: label, danger: true,
    message: history ? "将删除所有本地历史记录，无法撤销。" : "清除后需要重新填写 API Key 才能画图。" })) return;
  const s = useStudioStore.getState();
  if (history) await s.clearHistory();
  else await s.setAPIKey("");
  s.pushToast("已" + label, "success");
}

function external(url: string) {
  void openExternalURLForPlatform(url, OpenExternalURL).catch(report);
}

export function ChatSettings({ onClose }: { onClose: () => void }) {
  const [detail, show] = useState<Detail>();
  const close = () => show(undefined);
  const summary = useSummary(useChat().chat);
  const s = useStudioFields(["profiles", "activeProfileId", "aiProfileId", "completionSound", "setCompletionSoundEnabled",
    "configBackup", "cleanupPreviewCacheOnExit", "setCleanupPreviewCacheOnExit", "appUpdate", "appUpdateChecking",
    "checkForAppUpdatesManually", "openAppUpdateModal", "autoCheckAppUpdates", "setAutoCheckAppUpdates"]);
  const profile = s.profiles.find(p => p.id === s.activeProfileId);
  const agent = agentVerified(s) && pickAIProfile(s.profiles, s.aiProfileId, s.activeProfileId);
  const sound = s.completionSound;
  const latest = s.appUpdate?.hasUpdate && s.appUpdate.latestVersion;
  const canCheck = canCheckForAppUpdates();
  return <Modal open width={520} onClose={onClose} backdropClassName="isc-look-back" cardClassName="isc-look-card" bodyClassName="isc-look">
    <header className="isc-look-head">
      <button type="button" aria-label="返回" onClick={onClose}><ChevronLeft size={20} /></button>
      <h2>设置</h2>
    </header>
    <div className="isc-look-scroll">
      <section className="isc-settings-hero">
        <img src={logo} alt="" />
        <div>
          <b>Image Studio</b>
          <span>v{appVersion}{latest ? " · 有新版本 v" + latest : ""}</span>
        </div>
        <span className="isc-settings-status" data-on={!!profile}>
          <i />{profile ? (agent ? "画图和助手已连接" : "画图已连接") : "还没连上画图服务"}
        </span>
      </section>
      <Group title="服务">
        <Row icon={KeyRound} label="画图服务" note={profile ? profile.imageModelID || "默认模型" : "填 BASE_URL 和 API Key"} value={profile?.name || "未连接"} action={() => openImageServiceSetup()} />
        <Row icon={Bot} label="助手服务" note="助手模式用来理解你说的话" value={agent ? aiTextModelOf(agent) : "未连接"} action={openAgentSetup} />
      </Group>
      <Output />
      <Group title="提醒">
        <Row icon={BellRing} label="任务提示音" note="画好或失败时响一声" checked={sound.enabled} action={() => s.setCompletionSoundEnabled(!sound.enabled)} />
        {sound.enabled && <Row icon={Music} label="提示音" value={sound.mode === "custom" ? "自定义" : "默认"} action={() => show("提示音")} />}
      </Group>
      <Group title="外观"><Row icon={Palette} label="外观" note="主题色、深浅模式、文字大小" action={() => show("外观")} /></Group>
      <Group title="数据">
        <Row icon={HistoryIcon} label="本地历史" note="导出、导入或清理旧记录" value={summary ? `${summary.total}${summary.complete ? "" : "+"} 条` : "…"} action={() => show("本地历史")} />
        {s.configBackup.available && <Row icon={CloudUpload} label="配置备份" note="换手机时一键恢复服务配置" value={s.configBackup.error ? "备份失败" : undefined} action={() => show("配置备份")} />}
        <Row icon={Eraser} label="退出时清理预览缓存" note="省空间，下次打开预览会慢一点" checked={s.cleanupPreviewCacheOnExit}
          action={() => void s.setCleanupPreviewCacheOnExit(!s.cleanupPreviewCacheOnExit).catch(report)} />
      </Group>
      <Advanced />
      <Group title="应用">
        
        {canCheck && <>
          <Row icon={RefreshCw} label={s.appUpdateChecking ? "正在检查…" : "检查更新"} disabled={s.appUpdateChecking}
            value={latest && <b>有新版本 v{latest}</b>}
            action={() => latest ? s.openAppUpdateModal() : void s.checkForAppUpdatesManually()} />
          <Row icon={Wand2} label="自动检查更新" checked={s.autoCheckAppUpdates} action={() => s.setAutoCheckAppUpdates(!s.autoCheckAppUpdates)} />
        </>}
        <Row icon={Archive} label="版本历史" action={() => canReadAppReleaseHistory() ? show("版本历史") : external(repo + "/releases")} />
        <Row icon={Info} label="关于" action={() => show("关于")} />
        <Row icon={Github} label="GitHub" note="源码、问题反馈和下载" action={() => external(repo)} />
        
      </Group>
      <Group title="危险操作">
        <Row icon={KeyRound} label="清除 API Key" note="从本机移除保存的密钥" danger action={() => void clear(false).catch(report)} />
        <Row icon={Trash2} label="清空历史" note="删除所有作品记录，无法撤销" danger action={() => void clear(true).catch(report)} />
      </Group>
    </div>
    {detail === "外观" && <AppearanceSettings onClose={close} />}
    {detail === "关于" && <AboutImageStudioModal open onClose={close} licenseLabel="GNU AGPL v3.0"
      onOpenFeedback={() => external(repo + "/issues")} onOpenRepo={() => external(repo)}
      onOpenLicense={() => external("https://www.gnu.org/licenses/agpl-3.0.html")} />}
    {detail === "版本历史" && <ReleaseHistoryModal open onClose={close} />}
    {(detail === "提示音" || detail === "本地历史" || detail === "配置备份") &&
      <Modal open title={detail} onClose={close} cardClassName="isc-settings-sheet" bodyClassName="isc-settings-body">
        <Group>{detail === "提示音" ? <Sound /> : detail === "本地历史" ? <History /> : <Backup />}</Group>
      </Modal>}
  </Modal>;
}
