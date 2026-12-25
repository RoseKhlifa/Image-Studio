import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Archive, Bot, Grid2x2, KeyRound, LayoutGrid, Palette, Pencil, Pin, Settings } from "lucide-react";
import { Modal } from "../../../../components/common/Modal";
import { useStudioStore } from "../../../../state/studioStore";
import { useChat, type Chat } from "../contracts";
import { newSession } from "../ChatHeader";
import logo from "../brand-icon.png";
import { dayLabel, Thumbnail, usePress, useSummary } from "./filters";
import { AppearanceSettings } from "./AppearanceSettings";
import { openAgentSetup } from "../agent/AgentSetup";
import { openImageServiceSetup } from "../agent/ImageServiceSetup";
import { isImageServiceConfigured } from "../setup/setupState";
import { pickAIProfile, aiTextModelOf } from "../../../../lib/profiles";
import { agentVerified } from "../../../../state/androidAgent";
import type { SessionMode } from "../../../../types/domain";

const ChatSettings = lazy(() => import("../settings/ChatSettings").then(m => ({ default: m.ChatSettings })));

type Session = Chat["sessions"][number];

function Cover({ session }: { session: Session }) {
  const { chat } = useChat();
  const result = useSummary(chat, session.id);
  return <Thumbnail item={result?.items[0]} />;
}

function SessionRow({ session, options }: { session: Session; options: () => void }) {
  const { chat, nav } = useChat();
  const cover = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!cover.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: "100px",
    });
    observer.observe(cover.current);
    return () => observer.disconnect();
  }, []);
  const running = chat.running.has(session.id);
  const press = usePress(async () => {
    if (!chat.busy && (await chat.activate(session.id))) nav.home();
  }, options);
  const date = new Date(session.updatedAt);
  const hours = Math.floor((Date.now() - session.updatedAt) / 3600000);
  const time =
    dayLabel(+date) === "今天"
      ? hours > 0
        ? hours + " 小时前"
        : date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
      : dayLabel(+date, undefined, true);
  return (
    <button
      type="button"
      className="isc-session"
      aria-current={session.id === chat.current}
      aria-label={session.title || "新的画"}
      {...press}
    >
      <span ref={cover} className="isc-cover">
        {visible && session.coverItemId ? <Cover session={session} /> : <Thumbnail />}
      </span>
      <span>
        <b>{session.title || "新的画"}</b>
        <small>{running ? <><i className="isc-run" />正在画…</> : time}</small>
      </span>
      {session.pinned && <Pin size={16} />}
      <em className="isc-kind" aria-label={session.mode === "bench" ? "工作台" : "助手"}>
        {session.mode === "bench" ? <Grid2x2 size={13} strokeWidth={2} /> : <Bot size={13} strokeWidth={2} />}
      </em>
    </button>
  );
}

export function SessionList({ variant }: { variant: "rail" | "sidebar" | "drawer" }) {
  const context = useChat();
  const { chat, nav } = context;
  const profile = useStudioStore((s) => s.profiles.find((p) => p.id === s.activeProfileId));
  const configured = useStudioStore((s) => !!s.apiKey.trim());
  const agentProfile = useStudioStore((s) => agentVerified(s) ? pickAIProfile(s.profiles, s.aiProfileId, s.activeProfileId) : null);
  const [appearance, setAppearance] = useState(false);
  const [settings, setSettings] = useState(false);
  const [editing, setEditing] = useState<Session>();
  const [title, setTitle] = useState("");
  const result = useSummary(chat);
  function closeDrawer() {
    if (variant === "drawer") nav.close();
  }
  function gallery(scope: "all" | "archive") {
    closeDrawer();
    nav.push({ kind: "gallery", scope });
  }
  const groups = new Map<string, Session[]>();
  for (const s of chat.sessions) {
    const label = s.pinned ? "置顶" : dayLabel(s.updatedAt);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(s);
  }
  function galleryForSession() {
    nav.home();
    nav.push({ kind: "gallery", scope: "session" });
  }
  const close = () => setEditing(undefined);
  return (
    <div className="isc-library" data-variant={variant}>
      <div className="isc-brand">
        <img src={logo} alt="" />
        <b>Image Studio</b>
      </div>
      <ModeSwitch />
      <button
        type="button"
        className="isc-btn isc-new"
        data-tone="solid"
        aria-label={chat.mode === "bench" ? "新建画布" : "新对话"}
        disabled={chat.busy}
        onClick={() => newSession(context)}
      >
        <Pencil size={16} />
        <span>{chat.mode === "bench" ? "新建画布" : "新对话"}</span>
      </button>
      <button type="button" className="isc-entry" aria-label="我的作品" onClick={() => gallery("all")}>
        <LayoutGrid size={20} strokeWidth={1.75} />
        <span>我的作品</span>
        <small className="isc-count">{result ? result.total + (result.complete ? "" : "+") + " 张" : "统计中…"}</small>
      </button>
      <div className="isc-sessions">
        {Array.from(groups, ([label, rows]) => (
          <section key={label}>
            <h3>{label}</h3>
            {rows.map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                options={() => {
                  setEditing(session);
                  setTitle(session.title);
                }}
              />
            ))}
          </section>
        ))}
      </div>
      <footer>
        <button type="button" className="isc-entry" aria-label="外观" onClick={() => setAppearance(true)}>
          <Palette size={20} strokeWidth={1.75} />
          <span>外观</span>
        </button>
        <button type="button" className="isc-entry" aria-label="以前的记录" onClick={() => gallery("archive")}>
          <Archive size={20} strokeWidth={1.75} />
          <span>以前的记录</span>
        </button>
        <button
          type="button"
          className="isc-entry"
          aria-label="画图服务"
          onClick={() => {
            closeDrawer();
            openImageServiceSetup();
          }}
        >
          <KeyRound size={20} strokeWidth={1.75} />
          <span>画图服务</span>
          <small className="isc-status-ok">
            <i className="isc-dot" data-on={!!profile?.baseURL.trim() && configured} />
            {profile?.name || "未连接"}
          </small>
        </button>
        <button
          type="button"
          className="isc-entry"
          aria-label="助手服务"
          onClick={() => {
            closeDrawer();
            openAgentSetup();
          }}
        >
          <Bot size={20} strokeWidth={1.75} />
          <span>助手服务</span>
          <small className="isc-status-ok">
            <i className="isc-dot" data-on={!!agentProfile} />
            {agentProfile ? aiTextModelOf(agentProfile) : "未连接"}
          </small>
        </button>
        <button
          type="button"
          className="isc-entry"
          aria-label="设置"
          onClick={() => setSettings(true)}
        >
          <Settings size={20} strokeWidth={1.75} />
          <span>设置</span>
        </button>
      </footer>
      {appearance && <AppearanceSettings onClose={() => setAppearance(false)} />}
      {settings && <Suspense fallback={null}><ChatSettings onClose={() => setSettings(false)} /></Suspense>}
      {editing && (
        <Modal open title="管理对话" onClose={close} backdropClassName="isc-library-sheet">
          <form
            className="isc-library-menu"
            onSubmit={(e) => {
              e.preventDefault();
              if (title.trim()) {
                chat.rename(editing.id, title.trim());
                close();
              }
            }}
          >
            <input aria-label="对话名称" value={title} onChange={(e) => setTitle(e.target.value)} />
            <button className="isc-btn" data-tone="solid" disabled={!title.trim()}>
              重命名
            </button>
            <button
              type="button"
              onClick={() => {
                chat.pin(editing.id, !editing.pinned);
                close();
              }}
            >
              {editing.pinned ? "取消置顶" : "置顶"}
            </button>
            <button
              type="button"
              disabled={chat.busy}
              onClick={async () => {
                close();
                if (await chat.activate(editing.id)) galleryForSession();
              }}
            >
              查看对话作品
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}

const MODES: { mode: SessionMode; title: string; note: string; Icon: typeof Bot }[] = [
  { mode: "agent", title: "助手", note: "聊着画，记得前面说的", Icon: Bot },
  { mode: "bench", title: "工作台", note: "画布、蒙版、参数全在", Icon: Grid2x2 },
];

// Decides the mode of the next new session. Switching also opens a fresh
// session in that mode unless the current one already matches.
function ModeSwitch() {
  const context = useChat();
  const { chat } = context;
  const configured = useStudioStore(isImageServiceConfigured);
  const agentReady = useStudioStore(agentVerified);
  async function choose(mode: SessionMode) {
    if (chat.busy) return;
    if (mode === "agent" && configured && !agentReady) {
      openAgentSetup();
      return;
    }
    chat.setMode(mode);
    if (chat.currentMode() !== mode) await newSession(context);
  }
  return (
    <div className="isc-modes" role="radiogroup" aria-label="模式">
      {MODES.map(({ mode, title, note, Icon }) => (
        <button
          key={mode}
          type="button"
          role="radio"
          aria-checked={chat.mode === mode}
          aria-label={title}
          disabled={chat.busy}
          onClick={() => void choose(mode)}
        >
          <Icon size={16} strokeWidth={1.85} />
          <span>
            <b>{title}</b>
            <small>{note}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
