import { useLayoutEffect, type RefObject } from "react";

// 一行放不下时一级一级收起次要的东西（藏字数、按钮只留图标……）。收什么由 CSS 按
// data-squeeze 决定，这里只量宽度、定级数。
//
// 级数是累加的：收到第 3 级时属性值是 "1 2 3"，CSS 写 [data-squeeze~="2"] 就是
// 「第 2 级起」。
export const SQUEEZE_ATTR = "data-squeeze";

export function squeezeAttributeValue(level: number): string | null {
  if (level < 1) return null;
  return Array.from({ length: level }, (_, index) => String(index + 1)).join(" ");
}

type SqueezeTarget = Pick<Element, "getAttribute" | "setAttribute" | "removeAttribute">;

function applySqueeze(row: SqueezeTarget, level: number): void {
  const value = squeezeAttributeValue(level);
  if (row.getAttribute(SQUEEZE_ATTR) === value) return;
  if (value === null) row.removeAttribute(SQUEEZE_ATTR);
  else row.setAttribute(SQUEEZE_ATTR, value);
}

// 每次都从不收开始往上加，直到放得下或者收到最后一级；返回停在第几级。
// 从头试是为了地方变大时能退回去。
export function fitSqueeze(row: SqueezeTarget, levels: number, overflows: () => boolean): number {
  let level = 0;
  applySqueeze(row, level);
  while (level < levels && overflows()) {
    level += 1;
    applySqueeze(row, level);
  }
  return level;
}

// 直接子元素的右边有没有超出这一行的内容区（压到右内边距里也算）。所以被量的
// 子元素自己不能被压窄：要么 flex: none，要么像参数摘要那样本来就允许被裁掉。
function rowOverflows(row: HTMLElement): boolean {
  const style = getComputedStyle(row);
  const limit = row.getBoundingClientRect().right
    - (parseFloat(style.paddingRight) || 0)
    - (parseFloat(style.borderRightWidth) || 0);
  for (const child of Array.from(row.children)) {
    const rect = child.getBoundingClientRect();
    if (rect.width > 0 && rect.right > limit + 0.5) return true;
  }
  return false;
}

export function useSqueezeToFit(ref: RefObject<HTMLElement | null>, levels: number): void {
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row || typeof ResizeObserver === "undefined") return undefined;
    const fit = () => {
      fitSqueeze(row, levels, () => rowOverflows(row));
    };
    fit();
    // 行本身变宽变窄（窗口、侧栏）靠 ResizeObserver；里面的东西变了（排队胶囊出现、
    // 换了模型、字数多一位）靠 MutationObserver。fit 只改子元素的宽度，不改这一行
    // 的尺寸，所以不会再把 ResizeObserver 触发一遍。
    const resize = new ResizeObserver(fit);
    resize.observe(row);
    const mutation = new MutationObserver(fit);
    mutation.observe(row, { subtree: true, childList: true, characterData: true, attributeFilter: ["class"] });
    // 字体晚到会改变文字宽度，到了再量一次。
    let alive = true;
    void document.fonts?.ready.then(() => {
      if (alive) fit();
    });
    return () => {
      alive = false;
      resize.disconnect();
      mutation.disconnect();
    };
  }, [ref, levels]);
}
