import { useState, useSyncExternalStore } from "react";
import { useStudioStore } from "../../../../state/studioStore";
import type { Layer, Nav, Screen } from "../contracts";
import { createBack } from "./back";

type Entry =
  | { type: "screen"; key: number; screen: Screen }
  | { type: "layer"; key: number; layer: Layer }
  | { type: "registered"; key: number; id: string; dismiss: () => void; alive?: () => boolean };

// Back can run several times before React renders. Always read the live stack.
export function createStack(store = useStudioStore.getState) {
  const root: Extract<Entry, { type: "screen" }> = { type: "screen", key: 0, screen: { kind: "chat" } };
  let entries: Entry[] = [root];
  let key = 0;
  const listeners = new Set<() => void>();
  function publish() {
    let screen = root.screen;
    let layer: Layer | undefined;
    for (const entry of entries) {
      if (entry.type === "screen") screen = entry.screen;
      if (entry.type === "layer") layer = entry.layer;
    }
    if (snapshot.screen === screen && snapshot.layer === layer) return;
    snapshot = { ...snapshot, screen, layer };
    listeners.forEach(listener => listener());
  }

  function pop() {
    if (entries.length === 1) return false;
    entries.pop();
    publish();
    return true;
  }

  // A dialog whose page is already gone must never stay on the stack: it would
  // swallow back presses and sit above every page pushed after it.
  function prune() {
    entries = entries.filter(entry => entry.type !== "registered" || !entry.alive || entry.alive());
  }

  function close(): boolean {
    prune();
    const top = entries[entries.length - 1];
    if (top.type === "screen") return false;
    // Only unmount/open=false can remove a registered dialog. Dismiss may be vetoed.
    if (top.type === "registered") top.dismiss();
    else pop();
    return true;
  }

  let snapshot: Nav = {
    screen: root.screen,
    close,
    back: createBack(close, store, pop),
    show(layer) {
      prune();
      entries.push({ type: "layer", key: ++key, layer });
      publish();
    },
    push(screen) {
      if (screen.kind === "chat") return snapshot.home();
      prune();
      entries = entries.filter(entry => entry.type !== "layer");
      // A double tap (or opening another image from the viewer) must not stack a
      // second copy of the same page: one back press should always leave it.
      const top = entries.filter(entry => entry.type === "screen").at(-1);
      if (top && top !== root && top.screen.kind === screen.kind) {
        top.screen = screen;
        top.key = ++key;
        publish();
        return;
      }
      const index = entries.findIndex(entry => entry.type === "registered");
      entries.splice(index < 0 ? entries.length : index, 0, { type: "screen", key: ++key, screen });
      publish();
    },
    home() {
      prune();
      entries = entries.filter(entry => entry === root || entry.type === "registered");
      publish();
    },
    register(id, dismiss, alive) {
      entries = entries.filter(entry => entry.type !== "registered" || entry.id !== id);
      const registration = { type: "registered", key: ++key, id, dismiss, alive } as const;
      entries.push(registration);
      return () => { entries = entries.filter(entry => entry.key !== registration.key); };
    },
  };
  return {
    read: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export function useNav(): Nav {
  const [stack] = useState(() => createStack());
  return useSyncExternalStore(stack.subscribe, stack.read, stack.read);
}
