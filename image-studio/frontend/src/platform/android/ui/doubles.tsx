// P1 only. Delete this module when wiring P2–P8 into AndroidChatShell.
import { useCallback, useState } from "react";
import { Menu } from "lucide-react";
import { useChat } from "./contracts";
import type * as Slots from "./contracts";

const noop = () => {};
const empty = async () => {};




export const SessionList: Slots.SessionList = ({ variant }) => {
  const { nav } = useChat();
  return variant === "rail"
    ? <button className="isc-icon" aria-label="会话列表" onClick={() => nav.show({ kind: "drawer" })}><Menu /></button>
    : <div className="isc-session-placeholder"><strong>会话</strong><p>暂无会话</p></div>;
};
export const Conversation: Slots.Conversation = () => <div className="isc-center">描述你想创作的画面</div>;




export const Gallery: Slots.Gallery = () => null;
export const Viewer: Slots.Viewer = () => null;
export const CanvasScreen: Slots.CanvasScreen = () => null;
export const Actions = (_props: { item: Extract<Slots.Layer, { kind: "actions" }>["item"] }) => null;
export const useResultActions = (): Slots.ResultActions => ({ open: noop, edit: empty, save: empty });
