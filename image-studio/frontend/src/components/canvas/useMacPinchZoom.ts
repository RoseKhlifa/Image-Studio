import { useEffect, useRef } from "react";
import { zoomCanvasViewAt, type CanvasView } from "./canvasZoom";

// WebKit gesture events. WKWebView sends them for a trackpad pinch because
// the app never lets the page itself be magnified; other engines don't have
// them, so elsewhere this does nothing.
type GestureEventLike = Event & { scale?: unknown; clientX?: unknown; clientY?: unknown };

// Pinch to zoom the canvas on a Mac trackpad, around the point under the
// cursor where the pinch started.
export function useMacPinchZoom({
  element,
  enabled,
  getView,
  setView,
}: {
  element: HTMLElement | null;
  enabled: boolean;
  getView: () => CanvasView;
  setView: (view: CanvasView) => void;
}) {
  // Every zoom step re-renders the canvas; the listeners stay put and read
  // the latest view through this ref, so a pinch is never cut short.
  const latest = useRef({ getView, setView });
  latest.current = { getView, setView };

  useEffect(() => {
    if (!enabled || !element) return;
    let start: { view: CanvasView; point: { x: number; y: number } } | null = null;
    const pointOf = (event: GestureEventLike) => {
      const rect = element.getBoundingClientRect();
      const x = Number(event.clientX);
      const y = Number(event.clientY);
      return Number.isFinite(x) && Number.isFinite(y)
        ? { x: x - rect.left, y: y - rect.top }
        : { x: rect.width / 2, y: rect.height / 2 };
    };
    const onStart = (event: Event) => {
      event.preventDefault();
      start = { view: latest.current.getView(), point: pointOf(event as GestureEventLike) };
    };
    const onChange = (event: Event) => {
      event.preventDefault();
      const scale = Number((event as GestureEventLike).scale);
      if (!start || !Number.isFinite(scale) || scale <= 0) return;
      latest.current.setView(zoomCanvasViewAt(start.view, start.point, start.view.scale * scale));
    };
    const onEnd = (event: Event) => {
      event.preventDefault();
      start = null;
    };
    element.addEventListener("gesturestart", onStart);
    element.addEventListener("gesturechange", onChange);
    element.addEventListener("gestureend", onEnd);
    return () => {
      element.removeEventListener("gesturestart", onStart);
      element.removeEventListener("gesturechange", onChange);
      element.removeEventListener("gestureend", onEnd);
    };
  }, [element, enabled]);
}
