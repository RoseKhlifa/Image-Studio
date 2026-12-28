import { useHttpOptIn } from "./useHttpOptIn";
import { HeaderSection } from "../../../../components/CustomHeaders";
import { headerError } from "../../../../lib/customHeaders";
import { useEffect, useRef, useState } from "react";
import { Modal } from "../../../../components/common/Modal";
import { aiTextModelOf, canServeAI, DEFAULT_TEXT_MODEL, keyringUserFor } from "../../../../lib/profiles";
import { buildUpstreamModelCatalog } from "../../../../lib/upstreamModels";
import { requestAgentJSON } from "../../../../lib/agentTransport";
import { cleanBaseURL } from "../../../../lib/security";
import { GetStoredAPIKey, probeCurrentUpstream } from "../../../runtime/host";
import { useStudioStore } from "../../../../state/studioStore";
import { markAgentVerified, shareImages, useAgent } from "../../../../state/androidAgent";
import { useChat } from "../contracts";
import "./agent.css";

export function openAgentSetup() {
  useAgent.setState({ setup: true });
}
function close() {
  useAgent.setState({ setup: false });
}
export function AgentSetup() {
  return useAgent((s) => s.setup) ? <SetupForm /> : null;
}

function SetupForm() {
  const { chat, nav } = useChat();
  const s = useStudioStore.getState();
  const active = s.profiles.find((p) => p.id === s.activeProfileId);
  const separate = s.profiles.find((p) => p.id === s.aiProfileId && p.id !== active?.id && canServeAI(p));
  const [shared, setShared] = useState(!s.aiProfileId && canServeAI(active));
  const [url, setURL] = useState(separate?.baseURL ?? "");
  const [key, setKey] = useState("");
  const [sharedHeaders, setSharedHeaders] = useState(active?.customHeaders);
  const [separateHeaders, setSeparateHeaders] = useState(separate?.customHeaders);
  const [newHeaders, setNewHeaders] = useState<typeof separateHeaders>();
  const [model, setModel] = useState(
    separate ? aiTextModelOf(separate) : active ? aiTextModelOf(active) : DEFAULT_TEXT_MODEL,
  );
  const [models, setModels] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [images, setImages] = useState(() => shareImages());
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);
  const baseURL = cleanBaseURL(shared ? active?.baseURL || "" : url);
  const existing = shared ? active : separate && cleanBaseURL(separate.baseURL) === baseURL ? separate : undefined;
  // Changing the URL here creates a new channel. Keep its credentials separate.
  const customHeaders = shared ? sharedHeaders : existing ? separateHeaders : newHeaders;
  const setHeaders = shared ? setSharedHeaders : existing ? setSeparateHeaders : setNewHeaders;
  const http = useHttpOptIn(cleanBaseURL(url), separate);
  const allowInsecureConnection = shared ? !!active?.allowInsecureConnection : http.allowed;
  async function credentials() {
    const apiKey =
      (!shared && key.trim()) || (existing && (await GetStoredAPIKey(keyringUserFor(existing.id))))?.trim();
    if (!apiKey || !baseURL) throw new Error("请填好服务地址和 API Key");
    return { apiKey, customHeaders, baseURL, proxyMode: s.proxyMode, proxyURL: s.proxyURL, allowInsecureConnection };
  }
  async function list() {
    if (!shared && http.guard()) return setError(http.error);
    setError("");
    try {
      const c = await credentials();
      const reply = await probeCurrentUpstream(
        c.baseURL,
        c.apiKey,
        c.proxyMode,
        c.proxyURL,
        "responses",
        "sse",
        allowInsecureConnection,
        undefined,
        "openai",
        c.customHeaders,
      );
      setModels(buildUpstreamModelCatalog(reply.models).text.map((m) => m.id));
    } catch {
      setError("暂时读不到模型列表，可以手动填写");
    }
  }
  async function save() {
    if (!shared && http.guard()) return setError(http.error);
    const controller = (request.current = new AbortController());
    setBusy(true);
    setError("");
    try {
      const c = await credentials();
      const textModelID = model.trim();
      const result = await requestAgentJSON(
        {
          ...c,
          model: textModelID,
          instructions: "只返回 ok 为 true 的 JSON",
          input: "测试",
          schema: {
            type: "object",
            properties: { ok: { type: "boolean" } },
            required: ["ok"],
            additionalProperties: false,
          },
        },
        { signal: controller.signal },
      );
      controller.signal.throwIfAborted();
      if (result.ok !== true) throw new Error("测试没通过，请检查文字模型");
      let id = "";
      if (shared && active) {
        if (!(await s.updateProfile(active.id, { textModelID, customHeaders }))) throw new Error("保存失败");
      } else if (separate && existing) {
        id = separate.id;
        if (!(await s.updateProfile(id, { textModelID, customHeaders, allowInsecureConnection, ...(key.trim() ? { apiKey: c.apiKey } : {}) })))
          throw new Error("保存失败");
      } else {
        id = await s.createProfile({
          name: "助手服务",
          provider: "openai",
          apiMode: "responses",
          baseURL,
          apiKey: c.apiKey,
          customHeaders,
          textModelID,
          allowInsecureConnection,
          setActive: false,
        });
      }
      if (!(await s.setAIProfile(id))) throw new Error("助手服务未保存");
      markAgentVerified();
      shareImages(images);
      close();
      s.pushToast("助手服务已连接", "success");
    } catch (e) {
      setError(e instanceof Error ? e.message : "请检查助手服务");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={close} cardClassName="isc-agent-sheet" bodyClassName="isc-agent-body">
      <fieldset disabled={busy}>
        <h2>先连上助手服务</h2>
        <p>助手模式要用一个文字模型来理解你说的话、记住前面聊过什么。它和画图服务分开填，也可以直接用同一家。</p>
        <label>
          服务地址 <code>BASE_URL</code>
          <input
            value={shared ? active?.baseURL : url}
            disabled={shared}
            placeholder="https://api.example.com"
            onChange={(e) => {
              setURL(e.target.value);
              setModels([]);
            }}
          />
        </label>
        <label>
          API Key
          <input
            type="password"
            autoComplete="off"
            disabled={shared}
            value={shared ? "" : key}
            placeholder={existing ? "••••••••••••" : "sk-…"}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        <HeaderSection key={existing?.id ?? "new"} rows={customHeaders}
          onChange={(rows) => {
            setHeaders(rows);
            setModels([]);
          }} />
        {!shared && http.control}
        <label>
          文字模型 <small>可手动填写</small>
          <input
            value={model}
            list="isc-agent-models"
            onFocus={() => void list()}
            onChange={(e) => setModel(e.target.value)}
          />
          <datalist id="isc-agent-models">
            {models.map((id) => (
              <option key={id} value={id} />
            ))}
          </datalist>
        </label>
        <label>
          <input
            type="checkbox"
            checked={shared}
            disabled={!canServeAI(active)}
            onChange={(e) => { setShared(e.target.checked); setModels([]); }}
          />
          和画图服务用同一个地址和 Key
        </label>
        <label>
          <input type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} />
          把最近结果和参考图的缩略图发给助手
        </label>
        {error && <p role="alert">{error}</p>}
        <button disabled={!model.trim() || !!headerError(customHeaders)} onClick={save}>
          {busy ? "正在测试…" : "测试并保存"}
        </button>
        <button
          onClick={() => {
            close();
            nav.home();
            chat.setMode("bench");
            void chat.activate();
          }}
        >
          先用工作台
        </button>
      </fieldset>
    </Modal>
  );
}
