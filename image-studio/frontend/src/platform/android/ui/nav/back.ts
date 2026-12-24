type Fullscreen = { fullscreen: boolean; setFullscreen: (value: boolean) => Promise<void> };

export function createBack(
  dismiss: () => boolean,
  store: () => Fullscreen,
  popScreen: () => boolean,
) {
  let leavingFullscreen = false;
  return () => {
    if (dismiss()) return true;
    if (leavingFullscreen) return true;
    const state = store();
    if (!state.fullscreen) return popScreen();
    leavingFullscreen = true;
    void state.setFullscreen(false).finally(() => { leavingFullscreen = false; });
    return true;
  };
}

export function captureEscape(back: () => boolean) {
  function onKey(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
    if (!event.repeat && !back()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  // Pass the same options object to add and remove: some EventTarget
  // implementations (Node 24) do not match a bare `true` on removal.
  const options = { capture: true };
  window.addEventListener("keydown", onKey, options);
  return () => window.removeEventListener("keydown", onKey, options);
}
