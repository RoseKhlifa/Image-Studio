import type { HistoryItem } from "../types/domain";

// 应用自己发起、正在进行的拖出：原生拖拽（Windows / macOS 图片有本地文件时，
// 由后端发起系统拖放），或页面里的 HTML5 拖拽。拖出途中指针还在本窗口时，
// 全局的拖入导入要认出它，不能当成外部拖进来的图片。
//
// 原生拖拽在窗口里松手时，页面收到 drop 可能比后端返回「拖拽结束」还晚，
// 所以结束后再保留一小段时间。
const END_GRACE_MS = 1200;

type OutgoingDrag = { item: HistoryItem | null };

let active: OutgoingDrag | null = null;
let ended: { drag: OutgoingDrag; at: number } | null = null;

export function beginOutgoingDrag(item: HistoryItem | null): void {
  active = { item };
  ended = null;
}

export function endOutgoingDrag(now = Date.now()): void {
  if (active) ended = { drag: active, at: now };
  active = null;
}

// 正在进行（或刚结束）的自己发起的拖出；没有就返回 null。
export function currentOutgoingDrag(now = Date.now()): OutgoingDrag | null {
  if (active) return active;
  if (ended && now - ended.at < END_GRACE_MS) return ended.drag;
  return null;
}

// HTML5 拖拽：页面里任何一次 dragstart 都是自己发起的。已经由原生拖拽登记过
// （带着图片）的不覆盖。
export function trackPageDrags(target: Pick<Window, "addEventListener" | "removeEventListener">): () => void {
  const onStart = () => {
    if (!active) beginOutgoingDrag(null);
  };
  const onEnd = () => endOutgoingDrag();
  target.addEventListener("dragstart", onStart, true);
  target.addEventListener("dragend", onEnd, true);
  return () => {
    target.removeEventListener("dragstart", onStart, true);
    target.removeEventListener("dragend", onEnd, true);
  };
}
