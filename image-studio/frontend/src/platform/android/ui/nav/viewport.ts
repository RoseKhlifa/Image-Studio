import { subscribeChatInsets, type ChatInsets } from "../../chatBridge.ts";

export function bindViewport() {
  const viewport = window.visualViewport;
  const style = document.documentElement.style;
  const previous = new Map<string, string>();
  const write = (name: string, value: string) => {
    if (!previous.has(name)) previous.set(name, style.getPropertyValue(name));
    style.setProperty(name, value);
  };
  let keepFocus = 0;
  function resize() {
    write("--isc-vh", (viewport?.height || window.innerHeight) + "px");
    write("--isc-offset-top", (viewport?.offsetTop ?? 0) + "px");
    // When the keyboard shrinks the page, bring the field being typed in back
    // into view (inside scrolling sheets and forms too) once layout settles.
    const frame = globalThis.requestAnimationFrame ?? ((fn: FrameRequestCallback) => setTimeout(fn, 16) as unknown as number);
    (globalThis.cancelAnimationFrame ?? clearTimeout)(keepFocus);
    keepFocus = frame(() => {
      const field = document.activeElement;
      if (field instanceof HTMLElement && field.matches("input, textarea, select, [contenteditable='true']")) {
        field.scrollIntoView({ block: "nearest" });
        // Leave a little room under the field so it does not sit on the keyboard edge.
        const gap = (viewport?.height || window.innerHeight) - field.getBoundingClientRect().bottom;
        if (gap < 24) {
          let box = field.parentElement;
          while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
          box?.scrollBy({ top: 24 - gap });
        }
      }
    });
  }
  function insets(value?: ChatInsets) {
    for (const edge of ["top", "right", "bottom", "left"] as const) {
      const safe = "max(env(safe-area-inset-" + edge + ", 0px), " + (value?.[edge] ?? 0) + "px)";
      write("--isc-inset-" + edge, edge === "bottom" && value?.imeVisible ? "0px" : safe);
    }
  }
  resize();
  insets();
  const unsubscribe = subscribeChatInsets(insets);
  window.addEventListener("resize", resize);
  viewport?.addEventListener("resize", resize);
  viewport?.addEventListener("scroll", resize);
  return () => {
    unsubscribe();
    window.removeEventListener("resize", resize);
    viewport?.removeEventListener("resize", resize);
    viewport?.removeEventListener("scroll", resize);
    (globalThis.cancelAnimationFrame ?? clearTimeout)(keepFocus);
    previous.forEach((value, name) => style.setProperty(name, value));
  };
}
