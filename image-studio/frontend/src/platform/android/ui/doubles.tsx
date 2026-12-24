// P1 only. Delete this module when wiring P2–P8 into AndroidChatShell.
import { useCallback, useState } from "react";
import { Menu } from "lucide-react";
import { useChat } from "./contracts";
import type * as Slots from "./contracts";

const noop = () => {};
const empty = async () => {};
export const chatBridge: Slots.Bridge = { pick: async () => null, bind: () => noop };

export function useSessions(): Slots.Chat {
  const [ready, setReady] = useState(false);
  const init = useCallback(async () => setReady(true), []);
  return {
    ready, init, busy: false, current: "", sessions: [], turns: [], revision: 0, running: new Set(),
    activate: async () => true, rename: noop, pin: noop, send: empty, retry: empty, rerun: empty,
    attach: async () => false, append: noop, cancel: empty,
    query: async () => ({ items: [], total: 0, complete: true }),
  };
}

export function useNav(): Slots.Nav {
  const [screen, push] = useState<Slots.Screen>({ kind: "chat" });
  const [layer, show] = useState<Slots.Layer>();
  const close = () => show(undefined);
  const home = () => { close(); push({ kind: "chat" }); };
  return {
    screen, push, layer, show, close, home, register: () => noop,
    back: () => {
      if (layer) close();
      else if (screen.kind !== "chat") home();
      else return false;
      return true;
    },
  };
}

export const LayerHost: Slots.LayerHost = ({ children }) => <>{children}</>;
export const SessionList: Slots.SessionList = ({ variant }) => {
  const { nav } = useChat();
  return variant === "rail"
    ? <button className="isc-icon" aria-label="会话列表" onClick={() => nav.show({ kind: "drawer" })}><Menu /></button>
    : <div className="isc-session-placeholder"><strong>会话</strong><p>暂无会话</p></div>;
};
export const Conversation: Slots.Conversation = () => <div className="isc-center">描述你想创作的画面</div>;
export const Composer: Slots.Composer = ({ chips }) => <div className="isc-composer-placeholder">{chips}输入区尚未接入</div>;
export const ReferenceTray: Slots.ReferenceTray = () => null;
export const ParameterChips: Slots.ParameterChips = () => null;
export const ParameterSheet: Slots.ParameterSheet = () => null;
export const Gallery: Slots.Gallery = () => null;
export const Viewer: Slots.Viewer = () => null;
export const CanvasScreen: Slots.CanvasScreen = () => null;
export const Actions = (_props: { item: Extract<Slots.Layer, { kind: "actions" }>["item"] }) => null;
export const useResultActions = (): Slots.ResultActions => ({ open: noop, edit: empty, save: empty });
