import type { SourceImage } from "../../types/domain";
import { hasAndroidInvokeBridge, invokeAndroidNative } from "./nativeInvoke.ts";

// TODO: Import Bridge from ./ui/contracts once P1 lands.
type Bridge = {
  pick: (onPartial?: (failed: number) => void) => Promise<SourceImage[] | null>;
  bind: (back: () => boolean) => () => void;
};

export type ChatInsets = { top: number; right: number; bottom: number; left: number; imeVisible: boolean };
type Capabilities = { v: number; multiPick: boolean; insets?: ChatInsets };
type PickResult = {
  items: { path: string; name: string; size: number; previewB64?: string }[];
  failed: number;
};
type Back = (event: { v: number; id: string }) => boolean;
type ChatWindow = Window & {
  __imageStudioChatBack?: Back;
  __imageStudioChatInsets?: (value: ChatInsets) => void;
};

async function capabilities() {
  if (!hasAndroidInvokeBridge()) return null;
  const result = await invokeAndroidNative<Capabilities>("ChatCapabilities").catch(() => null);
  return result?.v === 1 ? result : null;
}

// Skip disposed bindings when overlapping mounts unbind out of order.
const disposed = new WeakMap<Back, Back | undefined>();

export const chatBridge: Bridge = {
  async pick(onPartial) {
    if (!(await capabilities())?.multiPick) return null;
    const { items, failed } = await invokeAndroidNative<PickResult>("OpenReferenceImages", { max: 9 });
    if (failed > 0) onPartial?.(failed);
    return items.map(({ path, name, size, previewB64 }) => ({
      path, name, size,
      ...(previewB64 ? { previewUrl: `data:image/jpeg;base64,${previewB64}` } : {}),
    }));
  },
  bind(back) {
    if (typeof window === "undefined") return () => {};
    const host = window as ChatWindow;
    let previous = host.__imageStudioChatBack;
    const handler: Back = event => event?.v === 1 && back() === true;
    host.__imageStudioChatBack = handler;
    return () => {
      disposed.set(handler, previous);
      if (host.__imageStudioChatBack !== handler) return;
      while (previous && disposed.has(previous)) previous = disposed.get(previous);
      if (previous) host.__imageStudioChatBack = previous;
      else delete host.__imageStudioChatBack;
    };
  },
};

export function subscribeChatInsets(listener: (value: ChatInsets) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const host = window as ChatWindow;
  const previous = host.__imageStudioChatInsets;
  let pushed = false;
  const handler = (value: ChatInsets) => {
    pushed = true;
    listener(value);
  };
  host.__imageStudioChatInsets = handler;
  void capabilities().then(result => {
    if (!pushed && host.__imageStudioChatInsets === handler && result?.insets) listener(result.insets);
  });
  return () => {
    if (host.__imageStudioChatInsets !== handler) return;
    if (previous) host.__imageStudioChatInsets = previous;
    else delete host.__imageStudioChatInsets;
  };
}
