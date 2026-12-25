import { lazy, Suspense, useMemo, Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import logo from "./brand-icon.png";
import { isModalDialogOpen } from "../../../components/common/modalState";
import { useStudioStore } from "../../../state/studioStore";
import { usePlatform } from "../../context";
import { ChatHeader, ProfileSheet, newSession } from "./ChatHeader";
import { ChatContext, useChat } from "./contracts";
import { chatBridge } from "../chatBridge";
import { useNav } from "./nav/stack";
import { LayerHost } from "./nav/LayerHost";
import { useSessions } from "./sessions";
import { Composer } from "./composer/Composer";
import { ReferenceTray } from "./composer/ReferenceTray";
import { ParameterChips } from "./params/ParameterChips";
import { ParameterSheet } from "./params/ParameterSheet";
import { Conversation } from "./stream/Conversation";
import { Actions, Viewer, useResultActions } from "./stream/Viewer";
import { AgentSetup } from "./agent/AgentSetup";
import { SettingsPages } from "./settings/pages";
import { ImageServiceSetup, openImageServiceSetup } from "./agent/ImageServiceSetup";
import { isImageServiceConfigured, markSetupCompleted, markSetupSkipped, readSetupDismissed } from "./setup/setupState";
import { SessionList } from "./library/SessionList";
import { useApplyThemeColor } from "./useThemeColor";
import "./styles/tokens.css";
import "./styles/shell.css";
import "./setup/setup.css";

const BenchScreen = lazy(() => import("./bench/BenchScreen").then(m => ({ default: m.BenchScreen })));
const Gallery = lazy(() => import("./library/Gallery").then(m => ({ default: m.Gallery })));
const CanvasScreen = lazy(() => import("./stream/CanvasScreen").then(m => ({ default: m.CanvasScreen })));

type ShellProps = { ready: boolean; children: ReactNode; bootstrapFailed?: boolean };

function Retry() {
  return <div className="isc-center" role="alert">
    <p>界面没能打开，重新加载试试</p>
    <button className="isc-btn" data-tone="solid" onClick={() => window.location.reload()}>重新加载</button>
  </div>;
}

class ChatBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Retry /> : this.props.children; }
}

export function AndroidChatShell(props: ShellProps) {
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    const previous = dataset.androidUi;
    dataset.androidUi = "chat";
    return () => {
      if (previous === undefined) delete dataset.androidUi;
      else dataset.androidUi = previous;
    };
  }, []);
  useApplyThemeColor();
  return <ChatBoundary><ChatProvider {...props} /></ChatBoundary>;
}

function ChatProvider({ ready, bootstrapFailed, children }: ShellProps) {
  const width = usePlatform().androidWidthClass ?? "compact";
  const nav = useNav();
  const chat = useSessions();
  const pending = useRef<Promise<void>>();
  const [failed, setFailed] = useState(false);
  const [initialized, setInitialized] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let mounted = true;
    pending.current ??= chat.init();
    pending.current.then(
      () => { if (mounted) setInitialized(true); },
      () => { if (mounted) setFailed(true); },
    );
    return () => { mounted = false; };
  }, [ready, chat.init]);

  return <ChatContext.Provider value={{ width, nav, chat, bridge: chatBridge }}>
    <LayerHost>
      {children}
      {bootstrapFailed || failed ? <Retry /> : ready && initialized && chat.ready
        ? <Workspace />
        : <div className="isc-center" role="status"><span className="isc-spinner" />正在准备…</div>}
    </LayerHost>
  </ChatContext.Provider>;
}

function Workspace() {
  const context = useChat();
  const { width, nav, chat } = context;
  const fullscreen = useStudioStore(s => s.fullscreen);
  const settingsOpen = useStudioStore(s => s.settingsOpen);
  const configured = useStudioStore(isImageServiceConfigured);
  const [setupDismissed, setSetupDismissed] = useState(readSetupDismissed);
  useEffect(() => {
    if (!configured) return;
    markSetupCompleted();
    setSetupDismissed(true);
  }, [configured]);
  const showGuide = !configured && !setupDismissed;
  const { screen, layer } = nav;
  const actions = useResultActions();
  // The stream uses navigation actions, but never the overlay stack. Keep its
  // context stable when a sheet opens or closes over a long conversation.
  const conversation = useMemo(() => (
    <ChatContext.Provider value={{ width, chat, bridge: chatBridge, nav: { ...nav, layer: undefined } }}>
      <Conversation />
    </ChatContext.Provider>
  ), [width, chat, screen, nav.show, nav.push, nav.close, nav.back, nav.home, nav.register]);
  // Each session keeps the mode it was created with; re-read when the list changes.
  const bench = useSessionMode(chat) === "bench";

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey)
        || layer || settingsOpen || isModalDialogOpen()) return;
      const key = event.key.toLowerCase();
      if (!["enter", "n", "w"].includes(key)) return;
      event.preventDefault();
      if (event.repeat) return;
      if (key === "w") nav.back();
      else if (key === "n") void newSession(context);
      else if (screen.kind === "chat" && configured && !bench && !chat.busy && !chat.running.has(chat.current)) void chat.send();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [context, configured, settingsOpen, bench]);

  const showHeader = !fullscreen && !(screen.kind === "chat" && showGuide) && !(screen.kind === "chat" && bench);

  return <div className="isc-shell" data-width={fullscreen ? "compact" : width}>
    {!fullscreen && width !== "compact" && <aside className="isc-side">
      <SessionList variant={width === "medium" ? "rail" : "sidebar"} />
    </aside>}
    <main className="isc-main">
      {showHeader && <ChatHeader />}
      <div className="isc-content">
        <Suspense fallback={<div className="isc-center"><span className="isc-spinner" /></div>}>
          {screen.kind === "gallery" ? <Gallery scope={screen.scope} actions={actions} />
            : screen.kind === "viewer" ? <Viewer item={screen.item} />
            : screen.kind === "canvas" ? <CanvasScreen />
            : showGuide ? <Setup onSkip={() => setSetupDismissed(true)} />
            : bench ? <BenchScreen />
            : conversation}
        </Suspense>
      </div>
      {screen.kind === "chat" && !showGuide && !bench && <Composer chips={<ParameterChips />} />}
    </main>
    {layer?.kind === "drawer" && <>
      <div className="isc-scrim" onClick={nav.close} aria-hidden="true" />
      <nav className="isc-drawer" aria-label="列表"><SessionList variant="drawer" /></nav>
    </>}
    {layer?.kind === "params" && <ParameterSheet section={layer.section} />}
    {layer?.kind === "profiles" && <ProfileSheet />}
    {layer?.kind === "reference" && <ReferenceTray previewIndex={layer.index} />}
    {layer?.kind === "actions" && <Actions item={layer.item} />}
    <AgentSetup />
    <ImageServiceSetup />
    <SettingsPages />
  </div>;
}

function useSessionMode(chat: ReturnType<typeof useChat>["chat"]) {
  return chat.sessions.find(s => s.id === chat.current)?.mode ?? "agent";
}

const SETUP_STEPS = [
  ["连上画图服务", "填写服务地址（BASE_URL）和 API Key"],
  ["说一句想要的画面", "比如「一只戴帽子的橘猫」"],
  ["保存到相册", "满意就存，不满意就接着改"],
] as const;

export function Setup({ onSkip }: { onSkip?: () => void }) {
  const restore = useStudioStore(s => s.restoreConfigBackup);
  const [restoring, setRestoring] = useState(false);
  return <section className="isc-setup">
    <div>
      <img className="isc-logo" src={logo} alt="" />
      <h1>欢迎使用 Image Studio</h1>
      <p className="isc-lead">只差一步，就能开始画图</p>
    </div>
    <ol className="isc-steps">
      {SETUP_STEPS.map(([title, note], index) => (
        <li key={title} className="isc-step" data-on={index === 0}>
          <span className="isc-step-n">{index + 1}</span>
          <div><b>{title}</b><span>{note}</span></div>
        </li>
      ))}
    </ol>
    <button className="isc-btn" data-tone="solid" data-block="true" disabled={restoring} onClick={() => openImageServiceSetup()}>开始连接</button>
    <button className="isc-btn" data-tone="plain" data-block="true" disabled={restoring} onClick={async () => {
      setRestoring(true);
      try { await restore(); } finally { setRestoring(false); }
    }}>{restoring ? "正在恢复…" : "我换过手机，恢复之前的设置"}</button>
    <button type="button" className="isc-setup-skip" disabled={restoring} onClick={() => {
      markSetupSkipped();
      onSkip?.();
    }}>先逛逛，稍后再连</button>
    <p className="isc-tip"><Info size={16} /><span>还没有 API Key？可以问给你提供服务的人，或者看看「使用帮助」。支持 OpenAI、Gemini、Grok 和各类中转。</span></p>
  </section>;
}
