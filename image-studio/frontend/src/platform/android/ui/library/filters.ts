import { createElement, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { Image } from "lucide-react";
import { historyFullSrc, historyPreviewSrc, useBlobURL } from "../../../../lib/images";
import type { HistoryItem } from "../../../../types/domain";
import type { Chat } from "../contracts";
import "./library.css";

export function dayLabel(time: number, now = new Date(), detailed = false) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (time >= +today) return "今天";
  today.setDate(today.getDate() - 1);
  if (time >= +today) return "昨天";
  return detailed ? new Date(time).toLocaleDateString("zh-CN") : "更早";
}

// Only request the first item for a visible cover, or the total for the works shortcut.
export function useSummary({ query, revision }: Chat, sessionId?: string) {
  const [result, setResult] = useState<Awaited<ReturnType<Chat["query"]>>>();
  useEffect(() => {
    let active = true;
    query({
      scope: sessionId ? "session" : "all",
      sessionId,
      mode: "all",
      keyword: "",
      offset: 0,
      limit: 1,
    }).then(
      (page) => {
        if (active) setResult(page);
      },
      () => {
        if (active) setResult(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [query, sessionId, revision]);
  return result;
}

export function Thumbnail({ item }: { item?: HistoryItem }) {
  const url = useBlobURL(item?.previewBlob ?? item?.imageBlob ?? null, item?.imageB64 ?? null);
  const src = historyPreviewSrc(item, url) || historyFullSrc(item, url);
  return src
    ? createElement("img", { src, alt: "", loading: "lazy", draggable: false })
    : createElement(Image, { size: 20 });
}

export function usePress(click: () => void, hold: () => void) {
  const timer = useRef<number>();
  const origin = useRef([0, 0]);
  const held = useRef(false);
  function cancel() {
    window.clearTimeout(timer.current);
  }
  useEffect(() => cancel, []);
  function show() {
    cancel();
    if (!held.current) hold();
    held.current = true;
  }
  return {
    onPointerDown(e: PointerEvent) {
      cancel();
      held.current = false;
      origin.current = [e.clientX, e.clientY];
      timer.current = window.setTimeout(show, 500);
    },
    onPointerMove(e: PointerEvent) {
      if (Math.hypot(e.clientX - origin.current[0], e.clientY - origin.current[1]) > 9) cancel();
    },
    onPointerCancel: cancel,
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onContextMenu(e: MouseEvent) {
      e.preventDefault();
      show();
    },
    onClick(e: MouseEvent) {
      if (!held.current || !e.detail) click();
      held.current = false;
    },
  };
}
