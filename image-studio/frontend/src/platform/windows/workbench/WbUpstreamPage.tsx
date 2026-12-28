import { headerError } from "../../../lib/customHeaders";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ClipboardPaste,
  Download,
  HelpCircle,
  Image as ImageIcon,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
  Upload,
  WandSparkles,
} from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import {
  ExportUpstreamConfigToFile,
  GetStoredAPIKey,
  ImportUpstreamConfigFromFile,
  LoadCodexAPIConfig,
  canLoadCodexAPIConfig,
  probeCurrentUpstream,
} from "../../runtime/host";
import {
  aiChannelUnavailableReason,
  aiTextModelOf,
  canServeAI,
  describeAIChannel,
  keyringUserFor,
  upstreamProviderLabel,
} from "../../../lib/profiles";
import { cleanBaseURL } from "../../../lib/security";
import { defaultImageModelFor } from "../../../lib/modelChoices";
import { buildUpstreamModelCatalog, type UpstreamModelCatalog } from "../../../lib/upstreamModels";
import {
  applyParsedUpstreamConfigImport,
  buildUpstreamConfigExportFile,
  parseUpstreamConfigImportFile,
  type UpstreamConfigExportProfile,
} from "../../../lib/upstreamConfigTransfer";
import type { APIMode, UpstreamProfile, UpstreamProvider } from "../../../types/domain";
import { WbFAQDialog } from "./WbFAQDialog";
import { wbConfirm } from "./WbConfirm";
import {
  SettingCard,
  SettingSelect,
  SettingsFooter,
  SettingsGroup,
  SettingsNote,
  SettingsPage,
  SettingsSub,
  type SettingSelectOption,
} from "./WbSettingsKit";
import { useWbSettingsLeaveGuard } from "./wbSettingsPages";
import { Flyout, MenuItem, MenuSeparator, cx, useFlyout } from "./wbPrimitives";
import { WbUpstreamEditor } from "./WbUpstreamEditor";
import { WbUpstreamImportDialog } from "./WbUpstreamImportDialog";
import { WbUpstreamProfileCards } from "./WbUpstreamProfileCards";
import "./wb-upstream.css";

// 设置里的「上游接口」页，合并了老的 UpstreamConfigModal：
// 最上面是「分工」：生图用哪条、AI 优化和反推用哪条（默认跟随生图渠道）；
// 中间是渠道列表（点一下 = 选中并编辑这条配置），下面是选中那条的连接表单。
// 改字段只动草稿，点「保存」才写进 store 和系统凭据存储。

const NEW_PROVIDER_CARDS: Array<{ id: UpstreamProvider; title: string; description: string }> = [
  { id: "openai", title: "OpenAI / 兼容中转", description: "默认 Images API 生图，也能做 AI 优化和反推。适合 OpenAI、NewAPI 和兼容中转" },
  { id: "google", title: "Google Gemini", description: "原生 /v1beta/interactions，使用 x-goog-api-key 与 Google payload" },
  { id: "grok", title: "Grok / xAI", description: "原生 Imagine generations / edits，图生图使用 JSON，不使用 multipart" },
];

// 草稿和已保存的配置是否一致 —— 只比「保存」会写的字段，并按 store 的写入
// 规则（trim、cleanBaseURL）先归一化，省得刚保存完又被判成有改动。
function sameProfile(draft: UpstreamProfile, stored: UpstreamProfile): boolean {
  return draft.name.trim() === stored.name.trim()
    && (draft.provider ?? "openai") === (stored.provider ?? "openai")
    && draft.apiMode === stored.apiMode
    && (draft.responsesTransport ?? "sse") === (stored.responsesTransport ?? "sse")
    && draft.requestPolicy === stored.requestPolicy
    && (draft.imagesNewAPICompat === true) === (stored.imagesNewAPICompat === true)
    && JSON.stringify(draft.customHeaders ?? []) === JSON.stringify(stored.customHeaders ?? [])
    && (draft.allowInsecureConnection === true) === (stored.allowInsecureConnection === true)
    && cleanBaseURL(draft.baseURL) === cleanBaseURL(stored.baseURL)
    && draft.textModelID.trim() === stored.textModelID.trim()
    && draft.imageModelID.trim() === stored.imageModelID.trim()
    && draft.reasoningEffort === stored.reasoningEffort
    && draft.concurrencyLimit === stored.concurrencyLimit
    && (draft.fallbackProfileId ?? "") === (stored.fallbackProfileId ?? "");
}

function codexProfileName(provider: string): string {
  const trimmed = provider.trim();
  return trimmed ? `Codex · ${trimmed}` : "Codex";
}

function profileOptionLabel(profile: UpstreamProfile): string {
  const provider = profile.provider ?? "openai";
  const name = profile.name || "未命名配置";
  return provider === "openai" ? name : `${name} · ${upstreamProviderLabel(provider)}`;
}

export function WbUpstreamPage({ onClose }: { onClose: () => void }) {
  const {
    profiles, activeProfileId, aiProfileId, isTestingKey,
    createProfile, updateProfile, deleteProfile, duplicateProfile, setActiveProfile, setAIProfile,
    testAPIKey, pushToast,
  } = useStudioFields([
    "profiles", "activeProfileId", "aiProfileId", "isTestingKey",
    "createProfile", "updateProfile", "deleteProfile", "duplicateProfile", "setActiveProfile", "setAIProfile",
    "testAPIKey", "pushToast",
  ]);
  const canSyncCodexConfig = canLoadCodexAPIConfig();

  // selectedId = 正在编辑的配置，可以和 active（当前生图渠道）不同。
  const [selectedId, setSelectedId] = useState<string>(activeProfileId);
  const [draft, setDraft] = useState<UpstreamProfile | null>(null);
  const [draftKey, setDraftKey] = useState("");
  // 从粘贴的普通文字认出来的新渠道草稿：还没落库，恒为「有未保存的修改」，
  // 必须用户点「保存」才写进 store 和系统凭据存储。
  const [pendingDraft, setPendingDraft] = useState(false);
  // 认出来以后把下面的连接表单滚进视野，用户马上能核对地址和 Key。
  const revealDraftRef = useRef(false);
  const draftAnchorRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!revealDraftRef.current || !draft) return;
    revealDraftRef.current = false;
    draftAnchorRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [draft]);
  // 凭据存储里当前的 key，用来判断 key 有没有被改过。
  const [savedKey, setSavedKey] = useState("");
  const [savedKeyLoaded, setSavedKeyLoaded] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [faqOpen, setFaqOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [syncingCodexConfig, setSyncingCodexConfig] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelCatalog, setModelCatalog] = useState<UpstreamModelCatalog | null>(null);
  const [modelCatalogError, setModelCatalogError] = useState<string | null>(null);
  const moreMenu = useFlyout();

  const stored = draft ? profiles.find((profile) => profile.id === draft.id) ?? null : null;
  // 待确认的新草稿在 store 里还没有对应条目，所以不比字段，直接算有改动。
  const dirty = !!draft && (pendingDraft || (!!stored && savedKeyLoaded && (draftKey !== savedKey || !sameProfile(draft, stored))));
  // 保存之后紧接着 onClose() 时，state 还没重渲染，所以保存里会直接改这个 ref。
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  // 同理：effect 里要看「现在是不是还有待确认草稿」，不能等重渲染。
  const pendingDraftRef = useRef(false);
  pendingDraftRef.current = pendingDraft;

  // 弹窗打开时的初始焦点：有可用配置就落在选中的渠道卡片上，
  // 新建出来的空配置落在 BASE_URL，一条都没有时落在第一个「新建」按钮。
  const focusTargetRef = useRef<"card" | "baseURL" | "new" | null>(null);
  if (focusTargetRef.current === null) {
    const initial = profiles.find((profile) => profile.id === activeProfileId) ?? profiles[0] ?? null;
    focusTargetRef.current = !initial ? "new" : initial.baseURL.trim() ? "card" : "baseURL";
  }

  // 切 selected（或配置被增删）→ 重新读草稿和凭据存储里的 key。
  // 只依赖 selectedId 和配置条数：保存只改内容不改条数，草稿不会被冲掉。
  useEffect(() => {
    // 待确认的新草稿还没落库，列表里找不到它，别被下面的重载冲掉。
    if (pendingDraftRef.current) return undefined;
    const state = useStudioStore.getState();
    const list = state.profiles;
    const sid = selectedId && list.some((profile) => profile.id === selectedId)
      ? selectedId
      : (state.activeProfileId || list[0]?.id || "");
    if (sid !== selectedId) setSelectedId(sid);
    const profile = list.find((item) => item.id === sid) ?? null;
    // 删掉 / 导入别的配置时，正在编辑的这条还在，就别把未保存的改动冲掉。
    if (profile && profile.id === draft?.id && dirtyRef.current) return undefined;
    let cancelled = false;
    setDraft(profile);
    setDraftKey("");
    setSavedKey("");
    setSavedKeyLoaded(false);
    setShowKey(false);
    setLoadingModels(false);
    setModelCatalog(null);
    setModelCatalogError(null);
    if (!profile) {
      setSavedKeyLoaded(true);
      return undefined;
    }
    GetStoredAPIKey(keyringUserFor(profile.id))
      .then((key) => {
        if (cancelled) return;
        setDraftKey(key ?? "");
        setSavedKey(key ?? "");
        setSavedKeyLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setSavedKeyLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  // draft 只用来判断「正在编辑的还是同一条」，不参与触发。
  }, [selectedId, profiles.length]);

  const canSave = !!draft && !headerError(draft.customHeaders) && !!draft.baseURL.trim() && !!draftKey.trim();

  // 有未保存改动时，换配置 / 新建 / 导入 / 关掉设置都先问一句。
  async function confirmDiscard(): Promise<boolean> {
    if (!dirtyRef.current) return true;
    const ok = await wbConfirm(pendingDraftRef.current
      ? {
          title: "放弃这条还没保存的渠道？",
          message: `从粘贴的文字认出来的「${draft?.name || "新渠道"}」还没有保存，离开后会丢失。`,
          confirmLabel: "放弃",
          danger: true,
        }
      : {
          title: "放弃未保存的修改？",
          message: `「${draft?.name || "当前配置"}」的改动还没有保存，离开后会丢失。`,
          confirmLabel: "放弃修改",
          danger: true,
        });
    // 用户同意离开 → 待确认草稿就此作废，不然后面的草稿重载会一直被挡着。
    if (ok) discardPendingDraft();
    return ok;
  }

  function clearPendingDraft() {
    pendingDraftRef.current = false;
    setPendingDraft(false);
  }

  // 放弃待确认草稿：它在 store 里没有对应条目，光清标记会在编辑器里留下一条
  // 存不下去的空草稿（id 是空串），所以同时把编辑器切回一条真实配置。
  function discardPendingDraft() {
    if (!pendingDraftRef.current) return;
    clearPendingDraft();
    dirtyRef.current = false;
    const state = useStudioStore.getState();
    const fallbackId = (state.profiles.find((profile) => profile.id === state.activeProfileId)
      ?? state.profiles[0])?.id ?? "";
    // selectedId 从空串变成真 id 会触发上面那段 effect，由它去读草稿和 key。
    setSelectedId(fallbackId);
    if (!fallbackId) setDraft(null);
  }

  useWbSettingsLeaveGuard(() => confirmDiscard());

  function patchDraft(patch: Partial<UpstreamProfile>) {
    if (!draft) return;
    const provider = patch.provider ?? draft.provider ?? "openai";
    setDraft({
      ...draft,
      ...patch,
      provider,
      apiMode: provider === "openai" ? patch.apiMode ?? draft.apiMode : "images",
    });
  }

  // 保存完把草稿换成 store 里的那份（name / baseURL 等被 trim 过），
  // 这样「有未保存的修改」不会一直亮着。
  function resyncDraft(id: string, key: string) {
    const fresh = useStudioStore.getState().profiles.find((profile) => profile.id === id) ?? null;
    if (fresh) setDraft(fresh);
    setSavedKey(key);
    setSavedKeyLoaded(true);
    clearPendingDraft();
    dirtyRef.current = false;
  }

  async function selectProfile(id: string) {
    if (id === selectedId) return;
    if (!(await confirmDiscard())) return;
    setSelectedId(id);
  }

  // 新建一律先用 Images API 生图（兼容面最广）；AI 优化和反推不看这个，
  // 始终走 Responses，所以不用为了 AI 再单独建一条 Responses 配置。
  async function handleNew(provider: UpstreamProvider = "openai", apiMode: APIMode = "images") {
    if (!(await confirmDiscard())) return;
    const id = await createProfile({
      provider,
      apiMode,
      requestPolicy: "openai",
      imageModelID: defaultImageModelFor(provider),
      setActive: useStudioStore.getState().profiles.length === 0, // 第一条自动 active，后面手动切
    });
    dirtyRef.current = false;
    setSelectedId(id);
  }

  async function handleDuplicate(profile: UpstreamProfile) {
    if (!(await confirmDiscard())) return;
    const newId = await duplicateProfile(profile.id);
    dirtyRef.current = false;
    if (newId) setSelectedId(newId);
  }

  async function handleDelete(profile: UpstreamProfile) {
    const ok = await wbConfirm({
      title: "删除上游配置",
      message: `确认删除「${profile.name || "当前配置"}」？\n这会同时清除这条配置对应的 API Key 凭据。删除后不可恢复。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    await deleteProfile(profile.id);
    // 删的是正在编辑的那条才换选中项；删别人不打断当前编辑。
    if (profile.id === selectedId) {
      dirtyRef.current = false;
      const remaining = useStudioStore.getState().profiles;
      setSelectedId(remaining[0]?.id ?? "");
    }
  }

  // 返回落库后的配置 id：待确认的新草稿是这一步才拿到 id 的。
  async function handleSave(): Promise<string> {
    if (!draft) return "";
    if (pendingDraft) {
      // 粘贴文字认出来的那条，到这一步才真正建出来并写凭据。
      const newId = await createProfile({
        name: draft.name,
        provider: draft.provider,
        apiMode: draft.apiMode,
        responsesTransport: draft.responsesTransport ?? "sse",
        requestPolicy: draft.requestPolicy,
        imagesNewAPICompat: draft.imagesNewAPICompat === true,
        customHeaders: draft.customHeaders,
        allowInsecureConnection: draft.allowInsecureConnection === true,
        baseURL: draft.baseURL,
        textModelID: draft.textModelID,
        imageModelID: draft.imageModelID,
        reasoningEffort: draft.reasoningEffort,
        concurrencyLimit: draft.concurrencyLimit,
        apiKey: draftKey,
        setActive: useStudioStore.getState().profiles.length === 0, // 第一条自动 active，后面手动切
      });
      setSelectedId(newId);
      resyncDraft(newId, draftKey);
      return newId;
    }
    await updateProfile(draft.id, {
      name: draft.name,
      provider: draft.provider,
      apiMode: draft.apiMode,
      responsesTransport: draft.responsesTransport ?? "sse",
      requestPolicy: draft.requestPolicy,
      imagesNewAPICompat: draft.imagesNewAPICompat === true,
      customHeaders: draft.customHeaders,
      allowInsecureConnection: draft.allowInsecureConnection === true,
      baseURL: draft.baseURL,
      textModelID: draft.textModelID,
      imageModelID: draft.imageModelID,
      reasoningEffort: draft.reasoningEffort,
      concurrencyLimit: draft.concurrencyLimit,
      fallbackProfileId: draft.fallbackProfileId,
      apiKey: draftKey,
    });
    resyncDraft(draft.id, draftKey);
    return draft.id;
  }

  async function handleSaveOnly() {
    if (!canSave) return;
    const pending = pendingDraft;
    await handleSave();
    pushToast(pending ? "已保存新渠道" : "已保存上游配置", "success");
  }

  // 「保存并测试连接」：先保存，关掉设置再测这一条。只测试，不改分工：
  // 正在编辑的渠道不会因此变成生图渠道。
  async function handleSaveAndTest() {
    if (!draft || !canSave) return;
    const testedId = await handleSave();
    if (!testedId) return;
    onClose();
    setTimeout(() => { void testAPIKey(testedId); }, 0);
  }

  async function handleSetActive(profile: UpstreamProfile) {
    await setActiveProfile(profile.id);
  }

  // AI 渠道改回「跟随生图渠道」。
  async function handleFollowAI() {
    if (!(await setAIProfile(""))) return;
    const next = describeAIChannel(useStudioStore.getState().profiles, "", useStudioStore.getState().activeProfileId);
    if (next.kind === "follow") {
      pushToast(`AI 优化和反推改为跟随生图渠道（现在是「${next.profile.name}」）`, "success");
    } else {
      pushToast(aiChannelUnavailableReason(next), "warn", 6000);
    }
  }

  async function handleSetAI(profile: UpstreamProfile) {
    // 正在编辑的这条按草稿判断（草稿刚改了服务商也算，设之前先保存）。
    const editing = draft && profile.id === draft.id ? draft : null;
    if (!canServeAI(editing ?? profile)) {
      pushToast("Google / Grok 渠道不能做 AI 优化和反推，请选一条 OpenAI 兼容渠道", "warn", 5000);
      return;
    }
    if (editing) {
      if (!canSave) {
        pushToast("先补全并保存这条配置的 BASE_URL 与 API Key", "warn", 5000);
        return;
      }
      await handleSave();
    } else {
      const key = await GetStoredAPIKey(keyringUserFor(profile.id)).catch(() => "");
      if (!profile.baseURL.trim() || !key.trim()) {
        pushToast("先补全并保存这条配置的 BASE_URL 与 API Key", "warn", 5000);
        return;
      }
    }
    if (await setAIProfile(profile.id)) {
      pushToast(`AI 优化和反推固定用「${profile.name}」，不再跟随生图渠道`, "success");
    }
  }

  // 「分工」里两个下拉框的回调。
  async function handleImageChoice(id: string) {
    if (id && id !== activeProfileId) await setActiveProfile(id);
  }

  async function handleAIChoice(id: string) {
    if (!id) {
      await handleFollowAI();
      return;
    }
    const profile = profiles.find((item) => item.id === id);
    if (profile) await handleSetAI(profile);
  }

  async function handleSyncCodex() {
    if (syncingCodexConfig) return;
    if (!(await confirmDiscard())) return;
    setSyncingCodexConfig(true);
    try {
      const imported = await LoadCodexAPIConfig();
      const name = codexProfileName(imported.provider);
      const existing = useStudioStore.getState().profiles.find((profile) => profile.name === name) ?? null;
      let syncedId = existing?.id ?? "";

      if (existing) {
        await updateProfile(existing.id, {
          name,
          provider: "openai",
          apiMode: "responses",
          requestPolicy: "openai",
          imagesNewAPICompat: false,
          baseURL: imported.baseURL,
          textModelID: existing.textModelID,
          imageModelID: existing.imageModelID,
          reasoningEffort: existing.reasoningEffort,
          concurrencyLimit: existing.concurrencyLimit,
          apiKey: imported.apiKey,
        });
        await setActiveProfile(existing.id);
        syncedId = existing.id;
      } else {
        syncedId = await createProfile({
          name,
          provider: "openai",
          apiMode: "responses",
          requestPolicy: "openai",
          baseURL: imported.baseURL,
          apiKey: imported.apiKey,
          setActive: true,
        });
      }

      setSelectedId(syncedId);
      setDraftKey(imported.apiKey);
      setShowKey(false);
      resyncDraft(syncedId, imported.apiKey);
      pushToast(`已同步 ${name}`, "success");
    } catch (error: any) {
      pushToast(`同步 Codex 配置失败:${error?.message ?? error}`, "error", 6000);
    } finally {
      setSyncingCodexConfig(false);
    }
  }

  async function handleExportConfigs() {
    try {
      const currentProfiles = useStudioStore.getState().profiles;
      if (currentProfiles.length === 0) {
        pushToast("当前没有可导出的上游配置", "warn");
        return;
      }
      const apiKeysById = Object.fromEntries(await Promise.all(
        currentProfiles.map(async (profile) => [profile.id, await GetStoredAPIKey(keyringUserFor(profile.id)).catch(() => "")] as const),
      ));
      const currentState = useStudioStore.getState();
      const payload = buildUpstreamConfigExportFile(currentProfiles, currentState.activeProfileId, apiKeysById, currentState.aiProfileId);
      const dst = await ExportUpstreamConfigToFile(JSON.stringify(payload, null, 2));
      if (dst) pushToast(`已导出上游配置 → ${dst.split(/[\\/]/).pop()}`, "success");
    } catch (error: any) {
      pushToast(`导出上游配置失败:${error?.message ?? error}`, "error", 6000);
    }
  }

  // 粘贴的普通文字认出来的那条：先不落库，装进渠道编辑器等用户确认，
  // 点「保存」才写进 store 和系统凭据存储，也不会自动发请求测试。
  function openRecognizedTextDraft(incoming: UpstreamConfigExportProfile) {
    // 这两个 ref 要立刻生效：紧接着可能就有草稿重载或者离开确认。
    pendingDraftRef.current = true;
    dirtyRef.current = true;
    revealDraftRef.current = true;
    setPendingDraft(true);
    setSelectedId("");
    setDraft({
      id: "", // 还没落库，没有真 id
      name: incoming.name,
      provider: incoming.provider ?? "openai",
      apiMode: incoming.apiMode,
      responsesTransport: incoming.responsesTransport,
      requestPolicy: incoming.requestPolicy,
      imagesNewAPICompat: incoming.imagesNewAPICompat,
      customHeaders: incoming.customHeaders,
      allowInsecureConnection: incoming.allowInsecureConnection,
      baseURL: incoming.baseURL,
      textModelID: incoming.textModelID,
      imageModelID: incoming.imageModelID,
      reasoningEffort: incoming.reasoningEffort,
      concurrencyLimit: incoming.concurrencyLimit,
      createdAt: incoming.createdAt,
    });
    setDraftKey(incoming.apiKey ?? "");
    setSavedKey("");
    setSavedKeyLoaded(true);
    setShowKey(false);
    setLoadingModels(false);
    setModelCatalog(null);
    setModelCatalogError(null);
    pushToast(`已认出一条新渠道「${incoming.name}」，核对一下再点「保存」`, "success", 6000);
  }

  async function handleImportFromRawJSON(raw: string, successPrefix = "已导入") {
    const parsed = parseUpstreamConfigImportFile(raw);
    // 不是支持的 JSON、是从普通文字认出来的 → 走「先确认再保存」。
    if (parsed.source === "text" && parsed.profiles[0]) {
      openRecognizedTextDraft(parsed.profiles[0]);
      return;
    }
    const result = await applyParsedUpstreamConfigImport(parsed, {
      getProfiles: () => useStudioStore.getState().profiles,
      createProfile,
      updateProfile,
      setActiveProfile,
      setAIProfile,
    });
    const targetId = result.activeProfileId || result.importedProfileIds[0] || selectedId;
    const selectedProfile = useStudioStore.getState().profiles.find((profile) => profile.id === targetId)
      ?? useStudioStore.getState().profiles[0]
      ?? null;
    if (selectedProfile) {
      const key = await GetStoredAPIKey(keyringUserFor(selectedProfile.id)).catch(() => "");
      setSelectedId(selectedProfile.id);
      setDraftKey(key);
      setShowKey(false);
      resyncDraft(selectedProfile.id, key);
    }
    pushToast(`${successPrefix} ${result.importedCount} 组上游配置`, "success");
  }

  async function handleImportConfigs() {
    if (!(await confirmDiscard())) return;
    try {
      const raw = await ImportUpstreamConfigFromFile();
      if (!raw) return;
      await handleImportFromRawJSON(raw, "已导入");
    } catch (error: any) {
      pushToast(`导入上游配置失败:${error?.message ?? error}`, "error", 6000);
    }
  }

  async function openQuickImport() {
    if (!(await confirmDiscard())) return;
    setImportOpen(true);
  }

  async function handleQuickImport(raw: string) {
    const text = raw.trim();
    if (!text) {
      pushToast("先粘贴 JSON 模板或者一段带地址和 Key 的文字", "warn");
      return;
    }
    try {
      await handleImportFromRawJSON(text, "已快捷导入");
      setImportOpen(false);
    } catch (error: any) {
      pushToast(`快捷导入失败:${error?.message ?? error}`, "error", 6000);
    }
  }

  async function handleLoadModels() {
    if (!draft) return;
    const apiKey = draftKey.trim();
    const baseURL = draft.baseURL.trim();
    if (!apiKey) {
      pushToast("先填入 API Key", "warn");
      return;
    }
    if (!baseURL) {
      pushToast("先填入上游 BASE_URL", "warn");
      return;
    }
    setLoadingModels(true);
    setModelCatalogError(null);
    try {
      const runtimeState = useStudioStore.getState();
      const result = await probeCurrentUpstream(
        baseURL,
        apiKey,
        runtimeState.proxyMode,
        runtimeState.proxyURL,
        draft.apiMode,
        draft.responsesTransport ?? "sse",
        draft.allowInsecureConnection === true,
        undefined,
        draft.provider,
        draft.customHeaders,
      );
      const catalog = buildUpstreamModelCatalog(result.models ?? []);
      setModelCatalog(catalog);
      if (result.responsesTransport === "websocket" && result.responsesTransportOK === false) {
        pushToast(
          `已拉取模型，但 Responses WebSocket 不可用:${result.responsesTransportError || "未返回具体原因"}`,
          "warn",
          7000,
        );
      } else {
        const message = result.responsesTransport === "websocket"
          ? `已加载 ${catalog.all.length} 个模型，Responses WebSocket 可用`
          : catalog.all.length > 0
            ? `已加载 ${catalog.all.length} 个模型`
            : `已连接上游，共返回 ${result.modelCount} 个条目，但没有可识别的模型 ID`;
        pushToast(message, catalog.all.length > 0 ? "success" : "warn");
      }
    } catch (error: any) {
      const message = `加载模型失败:${error?.message ?? error}`;
      setModelCatalogError(message);
      pushToast(message, "error", 6000);
    } finally {
      setLoadingModels(false);
    }
  }

  // AI 渠道：单独指定了就用那条，否则跟随生图渠道（Google / Grok 跟不了）。
  const aiChannel = describeAIChannel(profiles, aiProfileId, activeProfileId);
  const resolvedAIId = aiChannel.kind === "follow-unavailable" ? "" : aiChannel.profile.id;
  const explicitAIId = aiChannel.kind === "explicit" ? aiChannel.profile.id : "";
  const activeProfile = profiles.find((profile) => profile.id === activeProfileId) ?? null;

  const imageOptions: Array<SettingSelectOption<string>> = profiles.map((profile) => ({
    value: profile.id,
    label: profileOptionLabel(profile),
  }));
  if (!activeProfile) imageOptions.unshift({ value: activeProfileId, label: "未选择", disabled: true });
  const aiOptions: Array<SettingSelectOption<string>> = [
    {
      value: "",
      label: activeProfile && canServeAI(activeProfile)
        ? `跟随生图渠道（${activeProfile.name || "未命名配置"}）`
        : "跟随生图渠道（当前不可用）",
    },
    ...profiles.filter((profile) => canServeAI(profile)).map((profile) => ({ value: profile.id, label: profileOptionLabel(profile) })),
  ];
  const aiDescription = aiChannel.kind === "explicit"
    ? <>单独指定，不随生图切换 · 模型 <span className="wb-num wb-nowrap">{aiTextModelOf(aiChannel.profile)}</span></>
    : aiChannel.kind === "follow"
      ? <>跟随生图渠道 · 模型 <span className="wb-num wb-nowrap">{aiTextModelOf(aiChannel.profile)}</span></>
      : aiChannelUnavailableReason(aiChannel);

  const status = !draft
    ? null
    : isTestingKey
      ? { tone: "is-busy", text: "正在测试连接..." }
      : !canSave
        ? { tone: "is-warn", text: headerError(draft.customHeaders) || "BASE_URL 和 API Key 必须填齐才能保存" }
        : dirty
          ? { tone: "is-warn", text: "有未保存的修改" }
          : {
              tone: "is-ok",
              text: [
                draft.id === activeProfileId ? "当前生图渠道" : null,
                draft.id === resolvedAIId ? "当前 AI 渠道" : null,
              ].filter(Boolean).join(" · ") || "已保存",
            };

  // 「渠道」小标题和右边的统计 / 导入 / 新建 / 更多：空列表时在最上面，有配置时排在「分工」下面。
  const channelsHeader = (
    <SettingsSub
      title="渠道"
      actions={(
        <>
          {profiles.length > 0 ? (
            <button
              type="button"
              className="wb-btn is-sm"
              data-tip="上游统计|各渠道的成功率、耗时和花费"
              onClick={() => useStudioStore.getState().openUpstreamStats()}
            >
              <Activity className="wb-sm" aria-hidden="true" />统计
            </button>
          ) : null}
          <button type="button" className="wb-btn is-sm" onClick={() => void handleImportConfigs()}>
            <Upload className="wb-sm" aria-hidden="true" />导入
          </button>
          <button type="button" className="wb-btn is-sm" onClick={() => void handleNew()}>
            <Plus className="wb-sm" aria-hidden="true" />新建
          </button>
          <button
            type="button"
            className="wb-icon-btn is-sm"
            aria-label="更多渠道操作"
            data-tip="更多操作|粘贴导入、导出配置"
            {...moreMenu.anchorProps}
          >
            <MoreHorizontal />
          </button>
          <Flyout anchorRef={moreMenu.anchorRef} open={moreMenu.open} onClose={moreMenu.close} align="end" ariaLabel="渠道操作">
            <MenuItem
              icon={<ClipboardPaste />}
              onSelect={() => {
                moreMenu.close();
                void openQuickImport();
              }}
            >
              粘贴快捷导入
            </MenuItem>
            <MenuItem
              icon={<Download />}
              disabled={profiles.length === 0}
              onSelect={() => {
                moreMenu.close();
                void handleExportConfigs();
              }}
            >
              导出全部配置
            </MenuItem>
            {canSyncCodexConfig ? (
              <>
                <MenuSeparator />
                <MenuItem
                  icon={<RefreshCw />}
                  disabled={syncingCodexConfig}
                  onSelect={() => {
                    moreMenu.close();
                    void handleSyncCodex();
                  }}
                >
                  {syncingCodexConfig ? "正在同步 Codex 配置..." : "同步 Codex 配置"}
                </MenuItem>
              </>
            ) : null}
          </Flyout>
        </>
      )}
    />
  );

  return (
    <SettingsPage className="wb-up-page">

      {profiles.length === 0 ? (
        <>
          {channelsHeader}
          <SettingsNote>
            先保存一条可用配置。生图默认走 Images API；AI 优化和图片反推默认跟随生图渠道（走 Responses API），也可以单独指定一条 OpenAI 兼容渠道。
          </SettingsNote>
          <SettingsSub title="新建渠道" />
          <SettingsGroup label="新建渠道">
            {canSyncCodexConfig ? (
              <SettingCard
                icon={<RefreshCw aria-hidden="true" />}
                title="同步 Codex 配置"
                description="自动读取这台电脑里 Codex 的 base_url 和 OPENAI_API_KEY"
              >
                <button type="button" className="wb-btn is-sm" disabled={syncingCodexConfig} onClick={() => void handleSyncCodex()}>
                  {syncingCodexConfig ? "同步中..." : "同步"}
                </button>
              </SettingCard>
            ) : null}
            <SettingCard
              icon={<ClipboardPaste aria-hidden="true" />}
              title="粘贴快捷导入"
              description="JSON 模板（本应用导出文件、newapi_channel_conn、OpenCode provider），或一段带地址和 Key 的文字"
            >
              <button type="button" className="wb-btn is-sm" onClick={() => void openQuickImport()}>粘贴导入</button>
            </SettingCard>
            {NEW_PROVIDER_CARDS.map((item, index) => (
              <SettingCard
                key={item.id}
                icon={item.id === "openai" ? <Server aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
                title={item.title}
                description={item.description}
              >
                <button
                  type="button"
                  className="wb-btn is-sm"
                  data-autofocus={index === 0 && focusTargetRef.current === "new" ? "" : undefined}
                  onClick={() => void handleNew(item.id)}
                >
                  <Plus className="wb-sm" aria-hidden="true" />新建
                </button>
              </SettingCard>
            ))}
          </SettingsGroup>
          <SettingsNote className="wb-up-note">
            保存后会写入系统凭据存储。之后可以在这里继续新增多个上游配置，再按场景切换。
          </SettingsNote>
        </>
      ) : (
        <>
          <SettingsSub title="分工" />
          <SettingsGroup label="渠道分工">
            <SettingCard
              icon={<ImageIcon aria-hidden="true" />}
              title="生图"
              description="文生图和图生图的请求发给这条渠道"
            >
              <SettingSelect<string>
                label="生图渠道"
                value={activeProfileId}
                options={imageOptions}
                onChange={(id) => void handleImageChoice(id)}
              />
            </SettingCard>
            <SettingCard
              icon={<WandSparkles aria-hidden="true" />}
              title="AI 优化与反推"
              description={aiDescription}
              tone={aiChannel.kind === "follow-unavailable" ? "warn" : undefined}
            >
              <SettingSelect<string>
                label="AI 渠道"
                value={explicitAIId}
                options={aiOptions}
                onChange={(id) => void handleAIChoice(id)}
              />
            </SettingCard>
          </SettingsGroup>

          {channelsHeader}
          <WbUpstreamProfileCards
            profiles={profiles}
            selectedId={selectedId}
            activeProfileId={activeProfileId}
            aiProfileId={resolvedAIId}
            aiExplicit={aiChannel.kind === "explicit"}
            isTestingKey={isTestingKey}
            draftProvider={draft?.provider}
            autoFocusSelected={focusTargetRef.current === "card"}
            onSelect={(id) => void selectProfile(id)}
            onSetActive={(profile) => void handleSetActive(profile)}
            onSetAI={(profile) => void handleSetAI(profile)}
            onFollowAI={() => void handleFollowAI()}
            onDuplicate={(profile) => void handleDuplicate(profile)}
            onDelete={(profile) => void handleDelete(profile)}
          />

          {draft ? (
            <>
              <div ref={draftAnchorRef} aria-hidden="true" />
              <SettingsSub
                title={`${draft.name || "未命名配置"} · 连接`}
                actions={(
                  <button type="button" className="wb-btn is-sm" onClick={() => setFaqOpen(true)}>
                    <HelpCircle className="wb-sm" aria-hidden="true" />接口说明
                  </button>
                )}
              />
              <WbUpstreamEditor
                draft={draft}
                draftKey={draftKey}
                showKey={showKey}
                savedKeyLoaded={savedKeyLoaded}
                loadingModels={loadingModels}
                modelCatalog={modelCatalog}
                modelCatalogError={modelCatalogError}
                profiles={profiles}
                autoFocusBaseURL={focusTargetRef.current === "baseURL"}
                onPatch={patchDraft}
                onKeyChange={setDraftKey}
                onToggleShowKey={() => setShowKey((value) => !value)}
                onLoadModels={() => void handleLoadModels()}
              />
              <SettingsFooter
                start={status ? (
                  <>
                    <span className={cx("wb-dot", status.tone)} aria-hidden="true" />
                    <span>{status.text}</span>
                  </>
                ) : undefined}
              >
                <button type="button" className="wb-btn" disabled={!canSave} onClick={() => void handleSaveOnly()}>保存</button>
                <button
                  type="button"
                  className="wb-btn-primary is-plain"
                  disabled={!canSave || isTestingKey}
                  onClick={() => void handleSaveAndTest()}
                >
                  {isTestingKey ? "测试中..." : "保存并测试连接"}
                </button>
              </SettingsFooter>
            </>
          ) : (
            <p className="wb-hint wb-up-blank">在上面选一条配置，或新建一条。</p>
          )}
        </>
      )}

      <WbFAQDialog open={faqOpen} onClose={() => setFaqOpen(false)} />
      {importOpen ? (
        <WbUpstreamImportDialog onClose={() => setImportOpen(false)} onImport={handleQuickImport} />
      ) : null}
    </SettingsPage>
  );
}
