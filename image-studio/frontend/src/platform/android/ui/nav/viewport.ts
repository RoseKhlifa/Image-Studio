import { subscribeChatInsets, type ChatInsets } from "../../chatBridge.ts";

export function bindViewport() {
  const viewport = window.visualViewport;
  const style = document.documentElement.style;
  const previous = new Map<string, string>();
  const write = (name: string, value: string) => {
    if (!previous.has(name)) previous.set(name, style.getPropertyValue(name));
    style.setProperty(name, value);
  };
  function resize() {
    write("--isc-vh", (viewport?.height || window.innerHeight) + "px");
    write("--isc-offset-top", (viewport?.offsetTop ?? 0) + "px");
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
    previous.forEach((value, name) => style.setProperty(name, value));
  };
}
