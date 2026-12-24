import { ChevronLeft, Menu, SquarePen } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useChat } from "./contracts";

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
  const setActiveProfile = useStudioStore(s => s.setActiveProfile);
  const configure = useStudioStore(s => s.openUpstreamConfig);
  const profile = profiles.find(p => p.id === active);
  const session = chat.sessions?.find(s => s.id === chat.current);
  const onChat = nav.screen.kind === "chat";
  const title = onChat
    ? session?.title || "新的画"
    : nav.screen.kind === "gallery" && nav.screen.scope === "archive" ? "以前的记录" : SCREEN_TITLES[nav.screen.kind];
  const status = profile ? [model || profile.name, "已连接"].filter(Boolean).join(" · ") : "还没连上画图服务";

  return (
    <header className="isc-header">
      {!onChat ? (
        <button className="isc-icon" aria-label="返回" onClick={() => nav.back()}><ChevronLeft size={22} /></button>
      ) : width === "compact" ? (
        <button className="isc-icon" aria-label="打开列表" onClick={() => nav.show({ kind: "drawer" })}><Menu size={21} /></button>
      ) : null}
      <div className="isc-title">
        <span className="isc-title-text">{title}</span>
        {onChat && (
          <label className="isc-status">
            <i className="isc-dot" data-on={!!profile} />
            <span>{status}</span>
            <select aria-label="切换画图服务" value={profile ? "#" + profile.id : ""} disabled={chat.busy}
              onChange={event => {
                const id = event.currentTarget.value;
                if (id === "manage") configure("app");
                else if (id) void setActiveProfile(id.slice(1));
              }}>
              {!profile && <option value="" disabled>还没连上画图服务</option>}
              {profiles.map(p => <option key={p.id} value={"#" + p.id}>{p.name}</option>)}
              <option value="manage">管理画图服务…</option>
            </select>
          </label>
        )}
      </div>
      {onChat && (
        <button className="isc-icon" aria-label="画一张新的" disabled={chat.busy} onClick={() => void newSession(context)}>
          <SquarePen size={20} />
        </button>
      )}
    </header>
  );
}
