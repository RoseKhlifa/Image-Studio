import { useEffect } from "react";
import type React from "react";
import { wbLayer } from "./wbPrimitives";

// One tooltip for the whole workbench. Any element inside the root or the
// popover/dialog layer with data-tip="标题|副标题" shows it after a short hover
// (or right away on keyboard focus), centred below the element or above it
// near the bottom edge.
//
// Long text (a history prompt) opts in with data-tip-long: the whole data-tip
// is the body (it may contain "|"), data-tip-sub is an optional footer line,
// and the card wraps instead of staying on one line. data-tip-place="left"
// puts it beside the element, so a card for a tile in the history pane opens
// over the canvas instead of covering the neighbouring tiles.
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
        tip.setAttribute("role", "tooltip");
        document.body.appendChild(tip);
      }
      const long = element.hasAttribute("data-tip-long");
      tip.className = long ? "wb-tip is-long" : "wb-tip";
      let title = text;
      let sub = element.getAttribute("data-tip-sub") ?? "";
      if (!long) {
        // Only the first "|" separates title and subtitle; later ones stay in the subtitle.
        const split = text.indexOf("|");
        title = split < 0 ? text : text.slice(0, split);
        sub = split < 0 ? "" : text.slice(split + 1);
      }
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
      // A one-line tip whose text does not fit (a long tab name, a channel
      // name inside a reason) switches to the wrapped layout with the second
      // part as a footer, instead of spilling past its own border.
      if (!long && tip.scrollWidth > tip.clientWidth + 1) tip.className = "wb-tip is-long";
      const rect = element.getBoundingClientRect();
      const width = tip.offsetWidth;
      const height = tip.offsetHeight;
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = document.documentElement.clientHeight || window.innerHeight;
      let left = Math.max(6, Math.min(rect.left + rect.width / 2 - width / 2, vw - width - 6));
      let top = rect.bottom + 6;
      if (top + height > vh - 6) top = rect.top - height - 6;
      if (element.getAttribute("data-tip-place") === "left") {
        // Beside the element, top edges aligned; the right side if the left
        // has no room. Either way kept inside the window. An ancestor marked
        // data-tip-edge (the history pane) sets the horizontal edge, so a tile
        // in the second column does not get a card over the first column.
        const edge = element.closest<HTMLElement>("[data-tip-edge]")?.getBoundingClientRect() ?? rect;
        const before = edge.left - width - 8;
        const after = edge.right + 8;
        if (before >= 6 || after + width > vw - 6) {
          left = Math.max(6, before);
        } else {
          left = after;
        }
        top = Math.max(6, Math.min(rect.top, vh - height - 6));
      }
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
