import { AlignLeft, Check, ChevronLeft, ChevronRight, KeyRound, Pencil, X } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useChat } from "./contracts";
import { openImageServiceSetup } from "./agent/ImageServiceSetup";
import { isImageServiceConfigured, UNCONFIGURED_STATUS_TEXT } from "./setup/setupState";
import { agentVerified } from "../../../state/androidAgent";

export async function newSession({ chat, nav }: ReturnType<typeof useChat>) {
  if (!chat.busy && await chat.activate()) nav.home();
}

const SCREEN_TITLES: Record<string, string> = { gallery: "我的作品", canvas: "编辑图片", viewer: "查看图片" };

export function ChatHeader() {
  const context = useChat();
  const { nav, width, chat } = context;
  const profiles = useStudioStore(s => s.profiles);
  const active = useStudioStore(s => s.activeProfileId);
  const model = useStudioStore(s => s.imageModelID);
  const configured = useStudioStore(isImageServiceConfigured);
  const profile = profiles.find(p => p.id === active);
  const session = chat.sessions?.find(s => s.id === chat.current);
  const onChat = nav.screen.kind === "chat";
  const title = onChat
    ? session?.title || "新的画"
    : nav.screen.kind === "gallery" && nav.screen.scope === "archive" ? "以前的记录" : SCREEN_TITLES[nav.screen.kind];
  const agentReady = useStudioStore(agentVerified);
  const agent = (session?.mode ?? "agent") === "agent";
  const status = !configured ? UNCONFIGURED_STATUS_TEXT
    : agent ? (agentReady ? "助手 · 记得这段对话 · " + (model || profile?.name || "") : "助手 · 还没连上助手服务")
    : [model || profile?.name, "已连接"].filter(Boolean).join(" · ");

  return (
    <header className="isc-header">
      {!onChat ? (
        <button type="button" className="isc-icon" aria-label="返回" onClick={() => nav.back()}><ChevronLeft size={22} /></button>
      ) : width === "compact" ? (
        <button type="button" className="isc-icon" aria-label="打开列表" onClick={() => nav.show({ kind: "drawer" })}><AlignLeft size={20} strokeWidth={1.85} /></button>
      ) : null}
      <div className="isc-title">
        <span className="isc-title-text">{title}</span>
        {onChat && (
          <button
            type="button"
            className="isc-status"
            aria-label={configured ? "切换画图服务" : "去连接画图服务"}
            disabled={chat.busy}
            onClick={() => configured ? nav.show({ kind: "profiles" }) : openImageServiceSetup()}
          >
            <i className="isc-dot" data-on={configured} />
            <span>{status}</span>
          </button>
        )}
      </div>
      {onChat && (
        <button type="button" className="isc-icon" aria-label="画一张新的" disabled={chat.busy} onClick={() => void newSession(context)}>
          <Pencil size={20} strokeWidth={1.85} />
        </button>
      )}
    </header>
  );
}

export function ProfileSheet() {
  const { nav, width, chat } = useChat();
  const profiles = useStudioStore(s => s.profiles);
  const active = useStudioStore(s => s.activeProfileId);
  const setActiveProfile = useStudioStore(s => s.setActiveProfile);
  return <>
    <div className="isc-scrim" aria-hidden="true" onClick={nav.close} />
    <section
      role="dialog"
      aria-modal="true"
      aria-label="画图服务"
      className="isc-sheet isc-profiles"
      data-side={width === "expanded"}
    >
      <button type="button" className="isc-sheet-dismiss" aria-label="关闭画图服务" onClick={nav.close}>
        {width === "expanded" ? <X size={18} /> : <span className="isc-handle" />}
      </button>
      <header className="isc-sheet-head"><h2>画图服务</h2></header>
      <div className="isc-profile-list">
        {profiles.map(p => {
          const isCurrent = p.id === active;
          const detail = [p.imageModelID, p.baseURL].filter(Boolean).join(" · ");
          return (
            <button
              type="button"
              key={p.id}
              className="isc-profile-row"
              aria-pressed={isCurrent}
              disabled={chat.busy}
              onClick={() => {
                nav.close();
                if (!isCurrent) void setActiveProfile(p.id);
              }}
            >
              <span className="isc-profile-info">
                <b>{p.name || "未命名服务"}</b>
                {detail && <small>{detail}</small>}
              </span>
              {isCurrent && <Check size={18} className="isc-profile-check" />}
            </button>
          );
        })}
        <button
          type="button"
          className="isc-profile-row isc-profile-manage"
          onClick={() => {
            nav.close();
            openImageServiceSetup();
          }}
        >
          <KeyRound size={18} />
          <span className="isc-profile-info"><b>管理画图服务…</b></span>
          <ChevronRight size={18} className="isc-profile-arrow" />
        </button>
      </div>
    </section>
  </>;
}
