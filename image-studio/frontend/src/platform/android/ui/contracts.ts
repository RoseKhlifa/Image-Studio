import { createContext, useContext, type ReactElement, type ReactNode } from "react";
import type { AgentNote, ChatSession, HistoryItem, SessionMode, SourceImage } from "../../../types/domain";

export type Width = "compact"|"medium"|"expanded"
export type Section = "size"|"quality"|"count"|"style"|"advanced"
export type Screen = {kind:"chat"} | {kind:"gallery",scope:"all"|"archive"|"session"}
  | {kind:"canvas"} | {kind:"viewer",item:HistoryItem}
export type Layer = {kind:"drawer"} | {kind:"params",section:Section}
  | {kind:"reference",index:number} | {kind:"actions",item:HistoryItem} | {kind:"profiles"}
export type Nav = {
  screen:Screen, layer?:Layer, push:(s:Screen)=>void, show:(l:Layer)=>void,
  close:()=>void, home:()=>void, back:()=>boolean,
  register:(id:string, dismiss:()=>void, alive?:()=>boolean)=>()=>void
}
export type Turn = {id:string, sessionId:string, prompt:string, at:number,
  status:"running"|"done"|"partial"|"failed"|"cancelled", results:HistoryItem[],
  userText?:string, agent?:AgentNote,
  error?:string, rawPath?:string, failures:Record<number,string>}
export type Query = {scope:"all"|"archive"|"session",sessionId?:string,keyword:string,
  mode:"all"|"generate"|"edit",from?:number,to?:number,offset:number,limit:number}
// What the agent understood before drawing. Bench sessions and plain sends leave it empty.
export type SendIntent = { prompt:string, userText:string, agent:AgentNote }
export type Chat = {
  ready:boolean, busy:boolean, current:string, sessions:ChatSession[], turns:Turn[],
  // Mode for new sessions (drawer switch); each session keeps the mode it was created with.
  mode:SessionMode, setMode:(mode:SessionMode)=>void, currentMode:()=>SessionMode,
  running:ReadonlySet<string>, revision:number, init:()=>Promise<void>,
  activate:(id?:string)=>Promise<boolean>, rename:(id:string,title:string)=>void,
  pin:(id:string,value:boolean)=>void, send:(intent?:SendIntent)=>Promise<void>, retry:(id:string)=>Promise<void>,
  rerun:(item:HistoryItem)=>Promise<void>, attach:(item:HistoryItem)=>Promise<boolean>,
  append:(images:SourceImage[])=>void, cancel:()=>Promise<void>,
  query:(q:Query)=>Promise<{items:HistoryItem[],total:number,complete:boolean}>
}
export type ResultActions = {open:(i:HistoryItem)=>void,edit:(i:HistoryItem,mask:boolean)=>Promise<void>,save:(i:HistoryItem | HistoryItem[])=>Promise<void>}
export type Bridge = {pick:(onPartial?:(failed:number)=>void)=>Promise<SourceImage[]|null>, bind:(back:()=>boolean)=>()=>void}
export type Context = {width:Width, nav:Nav, chat:Chat, bridge:Bridge}

export const ChatContext = createContext<Context | null>(null);

export function useChat(): Context {
  const value = useContext(ChatContext);
  if (!value) throw new Error("useChat requires AndroidChatShell");
  return value;
}

type Slot<P = void> = (...args: [P] extends [void] ? [] : [P]) => ReactElement | null;
export type LayerHost = Slot<{ children: ReactNode }>;
export type Composer = Slot<{ chips: ReactNode }>;
export type ReferenceTray = Slot<{ previewIndex?: number }>;
export type ParameterChips = Slot;
export type ParameterSheet = Slot<{ section: Section }>;
export type Conversation = Slot;
export type Viewer = Slot<{ item: HistoryItem }>;
export type CanvasScreen = Slot;
export type SessionList = Slot<{ variant: "rail" | "drawer" | "sidebar" }>;
export type Gallery = Slot<{ scope: Query["scope"]; actions: ResultActions }>;
