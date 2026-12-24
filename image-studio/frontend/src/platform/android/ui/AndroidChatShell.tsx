import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Images } from "lucide-react";
import { Modal } from "../../../components/common/Modal";
import { isModalDialogOpen } from "../../../components/common/modalState";
import { useStudioStore } from "../../../state/studioStore";
import { usePlatform } from "../../context";
import { ChatHeader, newSession } from "./ChatHeader";
import { ChatContext, useChat } from "./contracts";
import {
  Actions, CanvasScreen, Composer, Conversation, Gallery, LayerHost, ParameterChips,
  ParameterSheet, ReferenceTray, SessionList, Viewer, chatBridge, useNav, useResultActions, useSessions,
} from "./doubles";
import "./styles/tokens.css";
import "./styles/shell.css";

type ShellProps = { ready: boolean; children: ReactNode; bootstrapFailed?: boolean };

function Retry() {
  return <div className="isc-center" role="alert">
    <p>无法加载创作界面</p>
    <button className="isc-primary" onClick={() => window.location.reload()}>重新加载</button>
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
        : <div className="isc-center" role="status">正在载入会话…</div>}
    </LayerHost>
  </ChatContext.Provider>;
}

function Workspace() {
  const context = useChat();
  const { width, nav, chat } = context;
  const fullscreen = useStudioStore(s => s.fullscreen);
  const settingsOpen = useStudioStore(s => s.settingsOpen);
  const configured = useStudioStore(s => !!s.apiKey.trim() &&
    s.profiles.some(p => p.id === s.activeProfileId && p.baseURL.trim()));
  const { screen, layer } = nav;
  const actions = useResultActions();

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
      else if (screen.kind === "chat" && configured && !chat.busy && !chat.running.has(chat.current)) void chat.send();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [context, configured, settingsOpen]);

  return <div className="isc-shell" data-width={fullscreen ? "compact" : width}>
    {!fullscreen && width !== "compact" && <aside className="isc-side">
      <SessionList variant={width === "medium" ? "rail" : "sidebar"} />
    </aside>}
    <main className="isc-main">
      {!fullscreen && <ChatHeader />}
      <div className="isc-content">
        {screen.kind === "gallery" ? <Gallery scope={screen.scope} actions={actions} />
          : screen.kind === "viewer" ? <Viewer item={screen.item} />
          : screen.kind === "canvas" ? <CanvasScreen />
          : configured ? <Conversation /> : <Setup />}
      </div>
      {screen.kind === "chat" && configured && <Composer chips={<ParameterChips />} />}
    </main>
    {layer?.kind === "drawer" && <Modal open title="会话列表" onClose={nav.close} backdropClassName="isc-backdrop" cardClassName="isc-drawer">
      <SessionList variant="drawer" />
    </Modal>}
    {layer?.kind === "params" && <ParameterSheet section={layer.section} />}
    {layer?.kind === "reference" && <ReferenceTray previewIndex={layer.index} />}
    {layer?.kind === "actions" && <Actions item={layer.item} />}
  </div>;
}

function Setup() {
  const configure = useStudioStore(s => s.openUpstreamConfig);
  const restore = useStudioStore(s => s.restoreConfigBackup);
  const [restoring, setRestoring] = useState(false);
  return <section className="isc-center">
    <div className="isc-mark"><Images size={32} /></div>
    <h1>开始创作</h1>
    <p>先配置图像服务，或恢复已有的配置备份。</p>
    <button className="isc-primary" disabled={restoring} onClick={() => configure("app")}>配置渠道</button>
    <button className="isc-secondary" disabled={restoring} onClick={async () => {
      setRestoring(true);
      try { await restore(); } finally { setRestoring(false); }
    }}>恢复配置备份</button>
  </section>;
}
