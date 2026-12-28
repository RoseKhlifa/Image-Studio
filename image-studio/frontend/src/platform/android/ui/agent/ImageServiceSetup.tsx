import { useHttpOptIn } from "./useHttpOptIn";
import { HeaderSection } from "../../../../components/CustomHeaders";
import { headerError } from "../../../../lib/customHeaders";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { Modal } from "../../../../components/common/Modal";
import { keyringUserFor } from "../../../../lib/profiles";
import { cleanBaseURL } from "../../../../lib/security";
import { buildUpstreamModelCatalog } from "../../../../lib/upstreamModels";
import { describeUpstreamError, upstreamErrorHeadline } from "../../../../lib/upstreamErrors";
import { GetStoredAPIKey, probeCurrentUpstream } from "../../../runtime/host";
import { useStudioStore } from "../../../../state/studioStore";
import type { UpstreamProvider } from "../../../../types/domain";
import "./agent.css";

// The short 「连上画图服务」 sheet for the chat UI: address, key, a model picked
// from what the service lists. Everything else keeps its default and lives
// under 「更多设置」 (the full form).
const useSheet = create<{ open: boolean; editId: string }>(() => ({ open: false, editId: "" }));
export function openImageServiceSetup(editId = "") {
  useSheet.setState({ open: true, editId });
}
const close = () => useSheet.setState({ open: false, editId: "" });

export function ImageServiceSetup() {
  return useSheet((s) => s.open) ? <SetupForm /> : null;
}

const PROVIDERS: { id: UpstreamProvider; label: string }[] = [
  { id: "openai", label: "OpenAI / 中转" },
  { id: "google", label: "Gemini" },
  { id: "grok", label: "Grok" },
];

function SetupForm() {
  const s = useStudioStore.getState();
  const editId = useSheet((x) => x.editId);
  const existing = s.profiles.find((p) => p.id === (editId || s.activeProfileId));
  const [provider, setProvider] = useState<UpstreamProvider>(existing?.provider ?? "openai");
  const [url, setURL] = useState(existing?.baseURL ?? "");
  const [key, setKey] = useState("");
  const [customHeaders, setCustomHeaders] = useState(existing?.customHeaders);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState(existing?.imageModelID ?? "");
  // Streaming shows the picture while it is drawn. Some relays (newapi) fail on
  // it with HTTP 502; 「中转兼容」 turns it off and asks for a plain result.
  const [preview, setPreview] = useState(existing?.imagesNewAPICompat !== true);
  const [phase, setPhase] = useState<"" | "listing" | "saving">("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);

  const baseURL = cleanBaseURL(url);
  const http = useHttpOptIn(baseURL, existing);
  async function apiKey() {
    const typed = key.trim();
    if (typed) return typed;
    // Keep the saved key when the user only changes the model or the address.
    return existing ? (await GetStoredAPIKey(keyringUserFor(existing.id)).catch(() => "")).trim() : "";
  }

  async function list() {
    const token = ++request.current;
    setError("");
    setNotice("");
    if (http.guard()) return setError(http.error);
    const k = await apiKey();
    if (!baseURL || !k) return setError("先填好服务地址和 API Key");
    setNotice("");
    setPhase("listing");
    try {
      const result = await probeCurrentUpstream(
        baseURL, k, s.proxyMode, s.proxyURL, "images", "sse",
        http.allowed, undefined, provider, customHeaders,
      );
      if (token !== request.current) return;
      const found = buildUpstreamModelCatalog(result.models ?? []).image.map((m) => m.id);
      setModels(found);
      if (!found.length) setError("连上了，但服务没有列出画图模型。请确认这个地址支持画图");
      else if (!found.includes(model)) setModel(found[0]);
    } catch (e) {
      if (token !== request.current) return;
      const message = e instanceof Error ? e.message : String(e);
      const info = describeUpstreamError(message);
      setError(info ? upstreamErrorHeadline(info) + "。" + info.hint : "连不上：" + message);
    } finally {
      if (token === request.current) setPhase("");
    }
  }

  async function save() {
    setError("");
    if (http.guard()) return setError(http.error);
    const k = await apiKey();
    if (!baseURL || !k) return setError("先填好服务地址和 API Key");
    if (!model) return setError("先点「读取模型列表」，再选一个模型");
    setPhase("saving");
    try {
      const patch = {
        provider,
        apiMode: "images" as const,
        baseURL,
        allowInsecureConnection: http.allowed,
        imageModelID: model,
        customHeaders,
        imagesNewAPICompat: provider === "openai" && !preview,
        ...(key.trim() ? { apiKey: k } : {}),
      };
      let id = existing?.id ?? "";
      if (existing) {
        if (!(await s.updateProfile(existing.id, patch))) throw new Error("保存失败，请再试一次");
      } else {
        id = await s.createProfile({ name: hostName(baseURL) || "画图服务", ...patch, apiKey: k, setActive: true });
      }
      if (id && useStudioStore.getState().activeProfileId !== id) await s.setActiveProfile(id);
      s.pushToast("画图服务已连接，用的是 " + model, "success");
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请再试一次");
    } finally {
      setPhase("");
    }
  }

  const busy = phase !== "";
  return (
    <Modal open onClose={close} cardClassName="isc-agent-sheet" bodyClassName="isc-agent-body">
      <fieldset disabled={busy}>
        <h2>连上画图服务</h2>
        <p>填服务地址和 API Key，再从服务提供的模型里选一个。支持 OpenAI、Gemini、Grok 和各类中转。</p>
        <div className="isc-seg" role="radiogroup" aria-label="服务类型">
          {PROVIDERS.map((p) => (
            <button key={p.id} type="button" role="radio" aria-checked={provider === p.id}
              onClick={() => { setProvider(p.id); setModels([]); setModel(""); }}>
              {p.label}
            </button>
          ))}
        </div>
        <label>
          服务地址 <code>BASE_URL</code>
          <input value={url} inputMode="url" autoCapitalize="off" spellCheck={false}
            placeholder="https://api.example.com" onChange={(e) => { setURL(e.target.value); setModels([]); }} />
        </label>
        <label>
          API Key
          <input type="password" autoComplete="off" value={key}
            placeholder={existing ? "已保存，不改就留空" : "sk-…"} onChange={(e) => { setKey(e.target.value); setModels([]); }} />
        </label>
        <HeaderSection rows={customHeaders} onChange={(rows) => { setCustomHeaders(rows); setModels([]); }} />
        {http.control}
        <label>
          画图模型 <small>从服务读取，不用自己填</small>
          {models.length ? (
            <select aria-label="画图模型" value={model} onChange={(e) => setModel(e.target.value)}>
              {models.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          ) : (
            <button type="button" className="isc-agent-list" onClick={() => void list()}>
              {phase === "listing" ? "正在读取…" : model ? "当前：" + model + " · 重新读取模型列表" : "读取模型列表"}
            </button>
          )}
        </label>
        {provider === "openai" && (
          <label className="isc-agent-check">
            <input type="checkbox" checked={preview} onChange={(e) => setPreview(e.target.checked)} />
            <span>画的时候显示预览<small>有的中转不支持，画图报 502 就关掉</small></span>
          </label>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        <button type="button" data-primary disabled={!model || !url.trim() || !!headerError(customHeaders)} onClick={() => void save()}>
          {phase === "saving" ? "正在保存…" : "保存并使用"}
        </button>
        <button type="button" onClick={() => { close(); useStudioStore.getState().openUpstreamConfig("app"); }}>
          更多设置（中转兼容、代理、并发等）
        </button>
      </fieldset>
    </Modal>
  );
}

function hostName(url: string) {
  try { return new URL(url).hostname.replace(/^(www|api)\./, ""); } catch { return ""; }
}
