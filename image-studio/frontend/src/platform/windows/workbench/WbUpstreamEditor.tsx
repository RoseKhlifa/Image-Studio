import { HeaderFields, headerHint, headerSummary } from "../../../components/CustomHeaders";
import {
  ListPlus,
  ChevronDown,
  Eye,
  EyeOff,
  Gauge,
  Image as ImageIcon,
  KeyRound,
  Link,
  LoaderCircle,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Sparkles,
  Tag,
  WandSparkles,
} from "lucide-react";
import {
  REASONING_EFFORT_OPTIONS,
  type APIMode,
  type ReasoningEffortValue,
  type RequestPolicy,
  type ResponsesTransport,
  type UpstreamProfile,
  type UpstreamProvider,
} from "../../../types/domain";
import { DEFAULT_TEXT_MODEL, apiModeLabel, requestPolicyLabel, upstreamProviderLabel } from "../../../lib/profiles";
import { defaultImageModelFor } from "../../../lib/modelChoices";
import {
  formatUpstreamModelLabel,
  preferredModelsForAPIMode,
  type UpstreamModelCatalog,
  type UpstreamModelDescriptor,
} from "../../../lib/upstreamModels";
import {
  SettingCard,
  SettingExpander,
  SettingRow,
  SettingSelect,
  SettingSwitch,
  SettingsGroup,
  SettingsNote,
  type SettingSelectOption,
} from "./WbSettingsKit";
import { Flyout, MenuHeader, MenuItem, MenuSeparator, useFlyout } from "./wbPrimitives";

// 单条上游配置的编辑区。字段和老的 UpstreamProfileEditor 一一对应：
// 主卡片放名称、服务商、BASE_URL、API Key、模型（Images API 时生图模型和 AI
// 文字模型分开填，Responses API 时一个请求模型两边共用，外加推理强度），其余按
// 「兼容与传输」「并发与失败切换」两个折叠卡分组。
// 改字段只动草稿，点保存才落盘。

const PROVIDER_OPTIONS: ReadonlyArray<SettingSelectOption<UpstreamProvider>> = [
  { value: "openai", label: upstreamProviderLabel("openai") },
  { value: "google", label: upstreamProviderLabel("google") },
  { value: "grok", label: upstreamProviderLabel("grok") },
];

// 生图默认走 Images API（兼容面最广），放在前面。AI 优化和反推不受这个影响，
// 始终走 Responses。
const API_MODE_OPTIONS: ReadonlyArray<SettingSelectOption<APIMode>> = [
  { value: "images", label: "Images API（推荐）" },
  { value: "responses", label: "Responses API" },
];

const TRANSPORT_OPTIONS: ReadonlyArray<SettingSelectOption<ResponsesTransport>> = [
  { value: "sse", label: "HTTP SSE" },
  { value: "websocket", label: "WebSocket mode" },
];

const REQUEST_POLICY_OPTIONS: ReadonlyArray<SettingSelectOption<RequestPolicy>> = [
  { value: "openai", label: requestPolicyLabel("openai") },
  { value: "compat", label: requestPolicyLabel("compat") },
];

const NATIVE_PROTOCOL_LABEL: Record<Exclude<UpstreamProvider, "openai">, string> = {
  google: "Google Interactions API",
  grok: "Grok Imagine Images API",
};

export function WbUpstreamEditor({
  draft,
  draftKey,
  showKey,
  savedKeyLoaded,
  loadingModels,
  modelCatalog,
  modelCatalogError,
  profiles,
  autoFocusBaseURL,
  onPatch,
  onKeyChange,
  onToggleShowKey,
  onLoadModels,
}: {
  draft: UpstreamProfile;
  draftKey: string;
  showKey: boolean;
  savedKeyLoaded: boolean;
  loadingModels: boolean;
  modelCatalog: UpstreamModelCatalog | null;
  modelCatalogError: string | null;
  profiles: UpstreamProfile[];
  // 新建出来的空配置：弹窗打开时初始焦点落在 BASE_URL 上。
  autoFocusBaseURL?: boolean;
  onPatch: (patch: Partial<UpstreamProfile>) => void;
  onKeyChange: (value: string) => void;
  onToggleShowKey: () => void;
  onLoadModels: () => void;
}) {
  const provider = draft.provider ?? "openai";
  const isOpenAI = provider === "openai";
  const isResponses = isOpenAI && draft.apiMode === "responses";
  const transport = draft.responsesTransport ?? "sse";
  const insecure = draft.allowInsecureConnection === true;

  const preferredModels = modelCatalog ? preferredModelsForAPIMode(modelCatalog, draft.apiMode) : null;
  const requestModels = modelCatalog
    ? (draft.apiMode === "responses" ? modelCatalog.all : preferredModels?.image ?? [])
    : [];
  const modelValue = isResponses ? draft.textModelID : draft.imageModelID;
  const modelPlaceholder = isResponses
    ? `留空=默认 ${DEFAULT_TEXT_MODEL}`
    : provider === "google"
      ? "例如 gemini-3.1-flash-image"
      : provider === "grok"
        ? "例如 grok-imagine-image"
        : "留空=默认 gpt-image-2.6-sunburst";
  // Images API 的 OpenAI 兼容渠道也能兼任 AI 渠道（走 /v1/responses），
  // 所以文字模型单独一栏；Responses 时请求模型两边共用，不再重复。
  const showTextModel = isOpenAI && !isResponses;
  const textModels = modelCatalog ? (modelCatalog.text.length > 0 ? modelCatalog.text : modelCatalog.all) : [];
  const modelTitle = !isOpenAI ? "请求模型 ID" : isResponses ? "请求模型" : "生图模型";

  const fallbackOptions: Array<SettingSelectOption<string>> = [{ value: "", label: "不自动切备用上游" }];
  for (const profile of profiles) {
    if (profile.id === draft.id || !profile.baseURL.trim()) continue;
    fallbackOptions.push({ value: profile.id, label: `${profile.name} · ${upstreamProviderLabel(profile.provider ?? "openai")}` });
  }
  const fallbackId = draft.fallbackProfileId ?? "";
  if (fallbackId && !fallbackOptions.some((option) => option.value === fallbackId)) {
    const missing = profiles.find((profile) => profile.id === fallbackId);
    fallbackOptions.push({ value: fallbackId, label: missing ? missing.name : "已删除的渠道" });
  }
  const fallbackName = fallbackOptions.find((option) => option.value === fallbackId && option.value)?.label ?? "";

  const compatSummary = isOpenAI
    ? [apiModeLabel(draft.apiMode), isResponses ? (transport === "websocket" ? "WebSocket" : "SSE") : null].filter(Boolean).join(" · ")
    : NATIVE_PROTOCOL_LABEL[provider];
  const concurrencySummary = [
    draft.concurrencyLimit > 0 ? `并发 ${draft.concurrencyLimit}` : "不限并发",
    fallbackName ? `失败后改用 ${fallbackName}` : null,
  ].filter(Boolean).join(" · ");

  return (
    <>
      <SettingsGroup label="连接">
        <SettingCard icon={<Tag aria-hidden="true" />} title="名称" description="显示在标题栏的上游按钮和渠道列表里">
          <input
            className="wb-input"
            aria-label="名称"
            value={draft.name}
            spellCheck={false}
            onChange={(event) => onPatch({ name: event.target.value })}
          />
        </SettingCard>

        <SettingCard
          icon={<Server aria-hidden="true" />}
          title="服务商请求方式"
          description="决定请求路径、认证头和请求体；第三方 OpenAI 兼容中转选「OpenAI / 兼容中转」"
        >
          <SettingSelect
            label="服务商请求方式"
            value={provider}
            options={PROVIDER_OPTIONS}
            onChange={(next) => onPatch({
              provider: next,
              apiMode: next === "openai" ? draft.apiMode : "images",
              imageModelID: draft.imageModelID || defaultImageModelFor(next),
            })}
          />
        </SettingCard>

        <SettingCard
          icon={<Link aria-hidden="true" />}
          title="BASE_URL"
          description={provider === "google"
            ? <>Google 官方填 <span className="wb-num">https://generativelanguage.googleapis.com</span>，应用自动拼接 <span className="wb-num">/v1beta/interactions</span></>
            : provider === "grok"
              ? <>xAI 官方填 <span className="wb-num">https://api.x.ai</span>，应用自动拼接 Imagine 请求路径</>
              : "中转站只填站点根地址，接口路径会自动补上，不要贴具体接口路径"}
        >
          <input
            className="wb-input wb-num"
            aria-label="BASE_URL"
            data-autofocus={autoFocusBaseURL ? "" : undefined}
            value={draft.baseURL}
            placeholder="https://your-relay.example.com"
            spellCheck={false}
            onChange={(event) => onPatch({ baseURL: event.target.value })}
          />
        </SettingCard>

        <SettingCard
          icon={<KeyRound aria-hidden="true" />}
          title="API Key"
          description="保存到系统凭据存储（凭据管理器 / Keychain / Secret Service），不在本地明文存放"
          className="wb-up-pair"
        >
          <input
            className="wb-input wb-num"
            type={showKey ? "text" : "password"}
            aria-label="API Key"
            value={draftKey}
            placeholder={savedKeyLoaded ? "sk-..." : "(加载中...)"}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => onKeyChange(event.target.value)}
          />
          <button
            type="button"
            className="wb-icon-btn is-sm"
            aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
            data-tip={showKey ? "隐藏" : "显示"}
            onClick={onToggleShowKey}
          >
            {showKey ? <EyeOff className="wb-sm" /> : <Eye className="wb-sm" />}
          </button>
        </SettingCard>

        <SettingCard
          icon={<ImageIcon aria-hidden="true" />}
          title={modelTitle}
          description={isResponses
            ? <>Responses 请求用这个模型，AI 优化和反推也用它。拉取列表走宿主侧请求 <span className="wb-num">/v1/models</span>，不受浏览器跨域影响</>
            : <>留空就用默认模型。拉取列表走宿主侧请求 <span className="wb-num">{provider === "google" ? "/v1beta/models" : "/v1/models"}</span>，不受浏览器跨域影响</>}
          className="wb-up-pair"
        >
          <input
            className="wb-input wb-num"
            aria-label={modelTitle}
            value={modelValue}
            placeholder={modelPlaceholder}
            spellCheck={false}
            onChange={(event) => onPatch(isResponses ? { textModelID: event.target.value } : { imageModelID: event.target.value })}
          />
          <ModelPicker
            loading={loadingModels}
            loaded={!!modelCatalog}
            models={requestModels}
            selectedId={modelValue}
            onLoad={onLoadModels}
            onSelect={(id) => onPatch(isResponses ? { textModelID: id } : { imageModelID: id })}
          />
        </SettingCard>

        {showTextModel ? (
          <SettingCard
            icon={<WandSparkles aria-hidden="true" />}
            title="AI 文字模型"
            description={<>这条渠道做 AI 优化和反推时用，请求走 <span className="wb-num">/v1/responses</span>。留空就用默认模型</>}
            className="wb-up-pair"
          >
            <input
              className="wb-input wb-num"
              aria-label="AI 文字模型"
              value={draft.textModelID}
              placeholder={`留空=默认 ${DEFAULT_TEXT_MODEL}`}
              spellCheck={false}
              onChange={(event) => onPatch({ textModelID: event.target.value })}
            />
            <ModelPicker
              loading={loadingModels}
              loaded={!!modelCatalog}
              models={textModels}
              selectedId={draft.textModelID}
              onLoad={onLoadModels}
              onSelect={(id) => onPatch({ textModelID: id })}
            />
          </SettingCard>
        ) : null}

        {isResponses ? (
          <SettingCard
            icon={<Sparkles aria-hidden="true" />}
            title="推理强度"
            description={<>默认 <span className="wb-num">xhigh</span>。低强度在部分模型或中转上可能不触发 <span className="wb-num">image_generation</span> 工具调用</>}
          >
            <SettingSelect<ReasoningEffortValue>
              label="推理强度"
              value={draft.reasoningEffort}
              options={REASONING_EFFORT_OPTIONS}
              onChange={(next) => onPatch({ reasoningEffort: next })}
            />
          </SettingCard>
        ) : null}

        <SettingExpander
          icon={<SlidersHorizontal aria-hidden="true" />}
          title="兼容与传输"
          description="请求协议、SSE 保活、中转扩展字段"
          value={compatSummary}
        >
          {isOpenAI ? (
            <SettingRow
              title="请求协议"
              description={draft.apiMode === "responses"
                ? "生图走 Responses 的 image_generation 工具，需要 key 有所填请求模型的权限。SSE 保活可防 Cloudflare 524"
                : "生图走标准 generations / edits，兼容性最广，推荐。AI 优化和反推不受影响，始终走 Responses"}
            >
              <SettingSelect<APIMode>
                label="请求协议"
                value={draft.apiMode}
                options={API_MODE_OPTIONS}
                onChange={(next) => onPatch({ apiMode: next })}
              />
            </SettingRow>
          ) : (
            <SettingRow title="请求协议" description="由服务商决定，不能更改">
              <span className="wb-hint">{NATIVE_PROTOCOL_LABEL[provider]}</span>
            </SettingRow>
          )}

          {isResponses ? (
            <SettingRow
              title="传输"
              description="默认 HTTP SSE，兼容性更稳。WebSocket mode 需要上游支持，当前只有桌面本地内核与 Android 壳层支持"
            >
              <SettingSelect<ResponsesTransport>
                label="传输"
                value={transport}
                options={TRANSPORT_OPTIONS}
                onChange={(next) => onPatch({ responsesTransport: next })}
              />
            </SettingRow>
          ) : null}

          {isOpenAI ? (
            <SettingRow
              title="参数策略"
              description={<>OpenAI 标准只发官方公开字段；兼容中转扩展会额外发送 <span className="wb-num">seed</span>、<span className="wb-num">negative_prompt</span> 这类 relay 常见字段</>}
            >
              <SettingSelect<RequestPolicy>
                label="参数策略"
                value={draft.requestPolicy}
                options={REQUEST_POLICY_OPTIONS}
                onChange={(next) => onPatch({ requestPolicy: next })}
              />
            </SettingRow>
          ) : null}

          {isOpenAI && draft.apiMode === "images" ? (
            <SettingRow
              title="Images API 中转兼容"
              description={<>newapi 生图不出图时可以试试：强制发送 <span className="wb-num">response_format=b64_json</span>，并关掉 <span className="wb-num">stream</span> / <span className="wb-num">partial_images</span>。默认关闭</>}
            >
              <SettingSwitch
                label="Images API 中转兼容"
                checked={draft.imagesNewAPICompat === true}
                onChange={(next) => onPatch({ imagesNewAPICompat: next })}
              />
            </SettingRow>
          ) : null}

          <SettingRow
            title="允许不安全连接"
            tone="warn"
            description={<>只在可信网络里开：允许远程 <span className="wb-num">http://</span>，并忽略 HTTPS / WSS 的自签名、过期或域名不匹配证书</>}
          >
            <SettingSwitch
              label="允许不安全连接"
              checked={insecure}
              onChange={(next) => onPatch({ allowInsecureConnection: next })}
            />
          </SettingRow>
        </SettingExpander>

        <SettingExpander
          icon={<ListPlus aria-hidden="true" />}
          title="自定义请求头"
          description={headerHint}
          value={headerSummary(draft.customHeaders)}
        >
          <HeaderFields key={draft.id} platform="wb" rows={draft.customHeaders} onChange={customHeaders => onPatch({ customHeaders })} />
        </SettingExpander>

        <SettingExpander
          icon={<Gauge aria-hidden="true" />}
          title="并发与失败切换"
          description="同时跑几个任务，失败后改用哪个渠道"
          value={concurrencySummary}
        >
          <SettingRow title="并发上限" description="这条配置跨所有标签页最多同时运行几个任务。0 或留空 = 不限制">
            <input
              className="wb-input wb-num"
              style={{ width: 76, textAlign: "center" }}
              type="number"
              min={0}
              step={1}
              aria-label="并发上限"
              value={draft.concurrencyLimit || ""}
              placeholder="不限"
              onChange={(event) => onPatch({ concurrencyLimit: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
            />
          </SettingRow>
          <SettingRow title="失败后改用" description="当前上游自动重试仍失败后，再用这里选定的渠道试一次。默认关闭">
            <SettingSelect<string>
              label="失败后改用"
              value={fallbackId}
              options={fallbackOptions}
              onChange={(next) => onPatch({ fallbackProfileId: next || undefined })}
            />
          </SettingRow>
        </SettingExpander>
      </SettingsGroup>

      {modelCatalogError ? <SettingsNote tone="danger" className="wb-up-note">{modelCatalogError}</SettingsNote> : null}

      {insecure ? (
        <SettingsNote tone="warn" className="wb-up-note">
          已允许不安全连接。开启后 API Key、提示词和图片可能被窃听或篡改，仅在可信网络中使用。
        </SettingsNote>
      ) : null}

      {draft.apiMode === "images" ? (
        <SettingsNote className="wb-up-note">
          {provider === "google"
            ? <>Google 原生请求走 <span className="wb-num">/v1beta/interactions</span>，认证使用 <span className="wb-num">x-goog-api-key</span>。</>
            : provider === "grok"
              ? <>Grok 文生图走 <span className="wb-num">/v1/images/generations</span>，图生图走 JSON 格式的 <span className="wb-num">/v1/images/edits</span>。</>
              : <>OpenAI Images API 走 <span className="wb-num">/v1/images/generations</span> 与 multipart <span className="wb-num">/v1/images/edits</span>。</>}
        </SettingsNote>
      ) : null}
    </>
  );
}

// 拉取列表：没拉过时是一个按钮，拉过之后同一个按钮改成模型下拉，
// 菜单最后一项是重新拉取。老版本一次最多列 12 个推荐模型，这里保持一致，
// 列表外的模型直接在输入框里手填。
const MODEL_MENU_LIMIT = 12;

function ModelPicker({
  loading,
  loaded,
  models,
  selectedId,
  onLoad,
  onSelect,
}: {
  loading: boolean;
  loaded: boolean;
  models: UpstreamModelDescriptor[];
  selectedId: string;
  onLoad: () => void;
  onSelect: (id: string) => void;
}) {
  const menu = useFlyout();
  const shown = models.slice(0, MODEL_MENU_LIMIT);
  const current = selectedId.trim();

  if (!loaded) {
    return (
      <button type="button" className="wb-btn is-sm" disabled={loading} onClick={onLoad}>
        {loading ? <LoaderCircle className="wb-sm wb-spin" aria-hidden="true" /> : <RefreshCw className="wb-sm" aria-hidden="true" />}
        {loading ? "拉取中..." : "拉取列表"}
      </button>
    );
  }

  return (
    <>
      <button type="button" className="wb-btn is-sm" disabled={loading} {...menu.anchorProps}>
        {loading ? <LoaderCircle className="wb-sm wb-spin" aria-hidden="true" /> : null}
        {loading ? "拉取中..." : `模型列表 ${models.length}`}
        <ChevronDown className="wb-xs" aria-hidden="true" />
      </button>
      <Flyout
        anchorRef={menu.anchorRef}
        open={menu.open}
        onClose={menu.close}
        align="end"
        ariaLabel="上游模型列表"
        className="wb-up-models wb-scroll"
      >
        <MenuHeader>{models.length > shown.length ? `推荐请求模型 · 共 ${models.length} 个` : "推荐请求模型"}</MenuHeader>
        {shown.length === 0 ? <div className="wb-up-models-empty">上游没有返回可识别的模型 ID</div> : null}
        {shown.map((model) => (
          <MenuItem
            key={model.id}
            className="wb-num"
            checked={model.id === current}
            onSelect={() => {
              menu.close();
              onSelect(model.id);
            }}
          >
            {formatUpstreamModelLabel(model)}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem
          icon={<RefreshCw />}
          onSelect={() => {
            menu.close();
            onLoad();
          }}
        >
          重新拉取
        </MenuItem>
      </Flyout>
    </>
  );
}
