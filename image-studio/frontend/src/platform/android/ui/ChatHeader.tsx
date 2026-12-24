import { ArrowLeft, ChevronDown, Menu, Plus, Settings } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useChat } from "./contracts";

export async function newSession({ chat, nav }: ReturnType<typeof useChat>) {
  if (!chat.busy && await chat.activate()) nav.home();
}

export function ChatHeader() {
  const context = useChat();
  const { nav, width, chat } = context;
  const profiles = useStudioStore(s => s.profiles);
  const active = useStudioStore(s => s.activeProfileId);
  const setActiveProfile = useStudioStore(s => s.setActiveProfile);
  const configure = useStudioStore(s => s.openUpstreamConfig);
  const openSettings = useStudioStore(s => s.openSettings);
  const profile = profiles.find(p => p.id === active);
  return (
    <header className="isc-header">
      {nav.screen.kind !== "chat" ? (
        <button className="isc-icon" aria-label="返回" onClick={nav.back}><ArrowLeft /></button>
      ) : width === "compact" ? (
        <button className="isc-icon" aria-label="会话列表" onClick={() => nav.show({ kind: "drawer" })}><Menu /></button>
      ) : null}
      <label className="isc-profile">
        <span>{profile?.name || "选择渠道"}</span><ChevronDown size={16} />
        <select aria-label="全局渠道" value={profile ? "#" + profile.id : ""} disabled={chat.busy}
          onChange={event => {
            const id = event.currentTarget.value;
            if (id === "manage") configure("app");
            else void setActiveProfile(id.slice(1));
          }}>
          {!profile && <option value="" disabled>选择渠道</option>}
          {profiles.map(p => <option key={p.id} value={"#" + p.id}>{p.name}</option>)}
          <option value="manage">管理渠道</option>
        </select>
      </label>
      <button className="isc-icon" aria-label="设置" onClick={openSettings}><Settings size={21} /></button>
      <button className="isc-icon" aria-label="新建会话" disabled={chat.busy} onClick={() => void newSession(context)}><Plus /></button>
    </header>
  );
}
