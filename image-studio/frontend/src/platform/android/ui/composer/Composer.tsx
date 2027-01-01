import { PromptFileButton } from "../../../../components/panel/usePromptFile";
import { AgentPanel } from "../agent/ThinkCard";
import { openImageServiceSetup } from "../agent/ImageServiceSetup";
import { SetupBanner } from "../setup/SetupBanner";
import { isImageServiceConfigured } from "../setup/setupState";
import { cancelAgent, understand, useAgent } from "../../../../state/androidAgent";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Camera, Images, ListPlus, Pencil, ScanSearch, Sparkles } from "lucide-react";
import { Modal } from "../../../../components/common/Modal";
import { PromptTemplateManagerModal } from "../../../../components/panel/PromptTemplateManagerModal";
import { pickAIProfile } from "../../../../lib/profiles";
import { appendPromptTemplateText } from "../../../../lib/promptTemplateInsert";
import { useStudioStore } from "../../../../state/studioStore";
import { createImageActions } from "../../../../state/studioStore.images";
import { useStudioFields } from "../../../../state/useStudioFields";
import { AndroidPromptTemplateModal } from "../../AndroidPromptTemplateModal";
import { useChat } from "../contracts";
import { ReferenceTray } from "./ReferenceTray";
import "./composer.css";

export function Composer({ chips }: { chips: ReactNode }) {
  const { chat } = useChat();
  return <SessionComposer key={chat.current} chips={chips} />;
}

function SessionComposer({ chips }: { chips: ReactNode }) {
  const { chat, bridge, nav } = useChat();
  const { prompt, isRunning, isOptimizingPrompt, isInferringPrompt, errorMessage,
    setField, pushToast, optimizePrompt, inferPromptFromCanvas } = useStudioFields([
    "prompt", "isRunning", "isOptimizingPrompt", "isInferringPrompt", "errorMessage",
    "setField", "pushToast", "optimizePrompt", "inferPromptFromCanvas",
  ]);
  const aiReady = useStudioStore(s => !!pickAIProfile(s.profiles, s.aiProfileId, s.activeProfileId)?.baseURL.trim());
  const [menu, setMenu] = useState<"add" | "templates" | "manage" | null>(null);
  const hasImage = useStudioStore(s => menu === "add" && !!s.currentImage);
  const [composing, setComposing] = useState(false);
  const [picking, setPicking] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const active = useRef(false);
  const thinking = useAgent(s => !!s.controller);
  useLayoutEffect(() => () => {
    cancelAgent();
    useAgent.setState({ manual: {} });
  }, []);
  const locked = thinking || chat.busy || isRunning || chat.running.has(chat.current) || picking
    || isOptimizingPrompt || isInferringPrompt;
  const disabled = locked || composing || !prompt.trim();
  function submit() {
    if (disabled) return;
    if (!isImageServiceConfigured(useStudioStore.getState())) {
      openImageServiceSetup();
      return;
    }
    void understand(prompt);
  }
  useLayoutEffect(() => {
    if (typeof window === "undefined") return;
    function shortcut(event: KeyboardEvent) {
      if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.isComposing || event.defaultPrevented || nav.layer ||
          document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      if (!disabled && !event.repeat) submit();
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [disabled, prompt, nav.layer]);
  const close = () => setMenu(null);

  useLayoutEffect(() => {
    active.current = !chat.busy;
    return () => { active.current = false; };
  }, [chat.busy]);

  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    const resize = () => {
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
    };
    resize();
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width !== field.clientWidth) {
        width = field.clientWidth;
        resize();
      }
    });
    observer.observe(field.parentElement!);
    return () => observer.disconnect();
  }, [prompt]);

  async function attach(files?: File[]) {
    if (locked) return;
    close();
    setPicking(true);
    const workspace = useStudioStore.getState().activeWorkspaceId;
    const valid = () => active.current && useStudioStore.getState().activeWorkspaceId === workspace;
    try {
      if (!files) {
        const images = await bridge.pick(count => {
          if (valid()) pushToast("有 " + count + " 张图片没能添加，请再试一次", "warn");
        });
        if (!valid()) return;
        if (images !== null) {
          if (images.length) chat.append(images);
          return;
        }
      }
      // Legacy import actions write after awaiting the host. Route only new
      // attachments to this chat, leaving the canvas and its edits intact.
      const legacy = createImageActions({
        getState() {
          const state = useStudioStore.getState();
          return {
            ...state,
            pushToast: (...args) => { if (valid()) state.pushToast(...args); },
          };
        },
        setState(update) {
          if (!valid()) return;
          const state = useStudioStore.getState();
          const patch = typeof update === "function" ? update(state) : update;
          if (patch.errorMessage) pushToast(patch.errorMessage, "warn");
          const added = patch.sources?.slice(state.sources.length);
          if (added?.length) chat.append(added);
          // The optional embedded-parameter restore action is a separate patch.
          else if (!("sources" in patch || "mode" in patch || "errorMessage" in patch)) {
            useStudioStore.setState(patch);
          }
        },
      });
      if (!files) await legacy.selectSourceImage();
      else for (const file of files) {
        if (!valid()) break;
        await legacy.importImageFile(file);
      }
    } catch {
      if (valid()) pushToast("没能添加图片，请再试一次", "warn");
    } finally {
      setPicking(false);
    }
  }

  return <div className="isc-dock">
    <AgentPanel/>
    <SetupBanner />
    <div className="isc-composer">
      <ReferenceTray />
      <div className="isc-input">
        <textarea ref={input} rows={1} aria-label="画面描述" placeholder="说说你想要什么画面…"
          value={prompt} readOnly={thinking || chat.busy || isOptimizingPrompt || isInferringPrompt}
          onChange={event => { cancelAgent(); setField("prompt", event.target.value); }}
          onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
          onKeyDown={event => {
            // The shell handles Ctrl/Meta+Enter. Plain Enter inserts a newline.
            if ((disabled && event.key === "Enter") || event.nativeEvent.isComposing || event.keyCode === 229) event.stopPropagation();
          }}
          onPaste={event => {
            const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith("image/"));
            if (!files.length) return;
            event.preventDefault();
            void attach(files);
          }} />
        {prompt && <small>{Array.from(prompt).length} 字</small>}
      </div>
      {errorMessage && !isRunning && !chat.turns.some(t => t.sessionId === chat.current && t.status !== "done")
        && <div className="isc-compose-error" role="alert">{errorMessage}</div>}
      <div className="isc-compose-row">
        <button type="button" className="isc-album" aria-label="添加图片或提示词" disabled={locked}
          onClick={() => setMenu("add")}><Camera size={20} strokeWidth={1.75} /></button>
        <div className="isc-compose-chips">{chips}</div>
        <button type="button" className="isc-magic" aria-disabled={!aiReady || disabled}
          onClick={() => {
            if (!aiReady) pushToast("先在设置里配置 AI 渠道，就能帮你写提示词了", "info");
            else if (!disabled) void optimizePrompt();
            else if (!prompt.trim()) pushToast("先写下你的想法吧", "info");
          }}><Sparkles size={16} />{isOptimizingPrompt ? "在写了" : "帮我写"}</button>
        <button type="button" className="isc-send" aria-label="发送" disabled={disabled}
          onClick={submit}><ArrowUp size={20} strokeWidth={1.9} /></button>
      </div>
    </div>
    {menu === "add" && <Modal open onClose={close} title="添加到对话">
      <div className="isc-add-menu">
        <PromptFileButton disabled={locked} onImported={() => { cancelAgent(); close(); }} />
        <button type="button" disabled={locked} onClick={() => void attach()}><Images size={20} />从相册选图</button>
        <button type="button" onClick={() => setMenu("templates")}><ListPlus size={20} />提示词模板与历史</button>
        <button type="button" onClick={() => { close(); nav.push({ kind: "canvas" }); }}><Pencil size={20} />打开画布</button>
        {hasImage && <button type="button" disabled={locked || !aiReady}
          onClick={() => { close(); void inferPromptFromCanvas(); }}><ScanSearch size={20} />描述画布里的图</button>}
      </div>
    </Modal>}
    {menu === "templates" && <AndroidPromptTemplateModal open onClose={close}
      onManageTemplates={() => setMenu("manage")}
      onPick={text => setField("prompt", appendPromptTemplateText(useStudioStore.getState().prompt, text))} />}
    {menu === "manage" && <PromptTemplateManagerModal open onClose={close} />}
  </div>;
}
