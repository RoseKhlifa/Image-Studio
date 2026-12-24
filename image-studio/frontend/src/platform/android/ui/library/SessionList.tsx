import { useEffect, useRef, useState } from "react";
import { Archive, KeyRound, LayoutGrid, Palette, Pencil, Pin, Settings } from "lucide-react";
import { Modal } from "../../../../components/common/Modal";
import { useStudioStore } from "../../../../state/studioStore";
import { useChat, type Chat } from "../contracts";
import { newSession } from "../ChatHeader";
import logo from "../brand-icon.png";
import { dayLabel, Thumbnail, usePress, useSummary } from "./filters";
import { AppearanceSettings } from "./AppearanceSettings";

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
    </button>
  );
}

export function SessionList({ variant }: { variant: "rail" | "sidebar" | "drawer" }) {
  const context = useChat();
  const { chat, nav } = context;
  const profile = useStudioStore((s) => s.profiles.find((p) => p.id === s.activeProfileId));
  const configured = useStudioStore((s) => !!s.apiKey.trim());
  const [appearance, setAppearance] = useState(false);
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
      <button
        type="button"
        className="isc-btn isc-new"
        data-tone="solid"
        aria-label="画一张新的"
        disabled={chat.busy}
        onClick={() => newSession(context)}
      >
        <Pencil size={16} />
        <span>画一张新的</span>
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
            useStudioStore.getState().openUpstreamConfig("app");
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
          aria-label="设置"
          onClick={() => {
            closeDrawer();
            useStudioStore.getState().openSettings();
          }}
        >
          <Settings size={20} strokeWidth={1.75} />
          <span>设置</span>
        </button>
      </footer>
      {appearance && <AppearanceSettings onClose={() => setAppearance(false)} />}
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
