import { useEffect } from "react";
import type React from "react";
import { wbLayer } from "./wbPrimitives";

// One tooltip for the whole workbench. Any element inside the root or the
// popover/dialog layer with data-tip="标题|副标题" shows it after a short hover
// (or right away on keyboard focus), centred below the element or above it
// near the bottom edge.
export function useWbTooltip(rootRef: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const scopes: HTMLElement[] = [root, wbLayer()];
    let tip: HTMLDivElement | null = null;
    let timer = 0;
    let current: HTMLElement | null = null;

    const hide = () => {
      window.clearTimeout(timer);
      current = null;
      if (tip) tip.hidden = true;
    };

    const show = (element: HTMLElement) => {
      const text = element.getAttribute("data-tip");
      if (!text || !element.isConnected || element.getAttribute("aria-expanded") === "true") return;
      if (!tip) {
        tip = document.createElement("div");
        tip.className = "wb-tip";
        tip.setAttribute("role", "tooltip");
        document.body.appendChild(tip);
      }
      // Only the first "|" separates title and subtitle; later ones stay in the subtitle.
      const split = text.indexOf("|");
      const title = split < 0 ? text : text.slice(0, split);
      const sub = split < 0 ? "" : text.slice(split + 1);
      const main = document.createElement("span");
      main.textContent = title;
      tip.replaceChildren(main);
      if (sub) {
        const secondary = document.createElement("span");
        secondary.className = "wb-tip-sub";
        secondary.textContent = sub;
        tip.appendChild(secondary);
      }
      tip.hidden = false;
      const rect = element.getBoundingClientRect();
      const width = tip.offsetWidth;
      const height = tip.offsetHeight;
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = document.documentElement.clientHeight || window.innerHeight;
      const left = Math.max(6, Math.min(rect.left + rect.width / 2 - width / 2, vw - width - 6));
      let top = rect.bottom + 6;
      if (top + height > vh - 6) top = rect.top - height - 6;
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    };

    const tipTarget = (target: EventTarget | null) => {
      const element = (target as Element | null)?.closest?.("[data-tip]") as HTMLElement | null;
      return element && scopes.some((scope) => scope.contains(element)) ? element : null;
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const element = tipTarget(event.target);
      if (element === current) return;
      hide();
      if (!element) return;
      current = element;
      timer = window.setTimeout(() => show(element), 450);
    };
    const onFocusIn = (event: FocusEvent) => {
      const element = tipTarget(event.target);
      if (!element || !element.matches(":focus-visible")) return;
      hide();
      current = element;
      show(element);
    };

    for (const scope of scopes) {
      scope.addEventListener("pointerover", onPointerOver);
      scope.addEventListener("pointerleave", hide);
      scope.addEventListener("focusin", onFocusIn);
      scope.addEventListener("focusout", hide);
    }
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("wheel", hide, true);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      for (const scope of scopes) {
        scope.removeEventListener("pointerover", onPointerOver);
        scope.removeEventListener("pointerleave", hide);
        scope.removeEventListener("focusin", onFocusIn);
        scope.removeEventListener("focusout", hide);
      }
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("wheel", hide, true);
      window.removeEventListener("keydown", hide, true);
      window.removeEventListener("blur", hide);
      tip?.remove();
    };
  }, [rootRef]);
}
