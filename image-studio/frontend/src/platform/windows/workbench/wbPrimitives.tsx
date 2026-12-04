import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type React from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight, Minus, Plus } from "lucide-react";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

// ---------- segmented control ----------
export type SegOption<T extends string | number> = {
  value: T;
  label: React.ReactNode;
  // Tooltip text, "title|sub" (see useWbTooltip).
  tip?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
};

export function Seg<T extends string | number>({
  value,
  options,
  onChange,
  size,
  fill,
  icons,
  ariaLabel,
  className,
}: {
  value: T | null;
  options: ReadonlyArray<SegOption<T>>;
  onChange: (value: T) => void;
  size?: "sm";
  fill?: boolean;
  icons?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div className={cx("wb-seg", size === "sm" && "is-sm", fill && "is-fill", icons && "is-icons", className)} role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          className={option.className}
          aria-pressed={option.value === value}
          aria-label={option.ariaLabel}
          data-tip={option.tip}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// ---------- switch ----------
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="wb-switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

// ---------- stepper ----------
export function Stepper({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  format,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void;
  label: string;
  format?: (value: number) => React.ReactNode;
}) {
  return (
    <div className="wb-stepper" role="group" aria-label={label}>
      <button type="button" aria-label={`减少${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>
        <Minus className="wb-sm" />
      </button>
      <output className="wb-num">{format ? format(value) : value}</output>
      <button type="button" aria-label={`增加${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>
        <Plus className="wb-sm" />
      </button>
    </div>
  );
}

// ---------- fold (uncontrolled <details>, so revealInspector can open it) ----------
export function Fold({
  id,
  title,
  summary,
  defaultOpen,
  className,
  children,
}: {
  id?: string;
  title: React.ReactNode;
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <details id={id} className={cx("wb-fold", className)} open={defaultOpen || undefined}>
      <summary>
        <ChevronRight className="wb-sm" />
        {title}
        {summary ? <span className="wb-fold-sum">{summary}</span> : null}
      </summary>
      <div className="wb-fold-body">{children}</div>
    </details>
  );
}

// ---------- flyouts and menus ----------
// Popovers and dialogs render into one fixed layer under <body> so pane
// overflow and content-visibility never clip them. The layer id also scopes
// form styles and tooltips.
export function wbLayer(): HTMLElement {
  let layer = document.getElementById("wb-layer");
  if (!layer) {
    layer = document.createElement("div");
    layer.id = "wb-layer";
    document.body.appendChild(layer);
  }
  return layer;
}
const flyoutLayer = wbLayer;

export function useFlyout<T extends HTMLElement = HTMLButtonElement>() {
  const anchorRef = useRef<T | null>(null);
  const [open, setOpen] = useState(false);
  return {
    anchorRef,
    open,
    setOpen,
    toggle: () => setOpen((value) => !value),
    close: () => setOpen(false),
    // Spread onto the anchor button.
    anchorProps: {
      ref: anchorRef,
      "aria-haspopup": true as const,
      "aria-expanded": open,
      onClick: () => setOpen((value) => !value),
    },
  };
}

export function Flyout({
  anchorRef,
  open,
  onClose,
  align = "start",
  side = "bottom",
  className,
  role = "menu",
  ariaLabel,
  children,
}: {
  anchorRef: React.RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  align?: "start" | "end";
  side?: "bottom" | "top";
  className?: string;
  role?: "menu" | "dialog";
  ariaLabel?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return undefined;
    }
    const place = () => {
      const anchor = anchorRef.current;
      const element = ref.current;
      if (!anchor || !element) return;
      const rect = anchor.getBoundingClientRect();
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = document.documentElement.clientHeight || window.innerHeight;
      let left = align === "end" ? rect.right - width : rect.left;
      left = Math.max(8, Math.min(left, vw - width - 8));
      const below = rect.bottom + 6;
      const above = rect.top - height - 6;
      let top = side === "top" ? above : below;
      if (side === "bottom" && below + height > vh - 8 && above >= 8) top = above;
      if (side === "top" && above < 8) top = below;
      setPos({ left, top: Math.max(8, top) });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, anchorRef, align, side]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onCloseRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onCloseRef.current();
      anchorRef.current?.focus();
    };
    const onBlur = () => onCloseRef.current();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [open, anchorRef]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={ref}
      className={cx("wb-pop", className)}
      role={role}
      aria-label={ariaLabel}
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999, visibility: "hidden" }}
    >
      {children}
    </div>,
    flyoutLayer(),
  );
}

export function MenuItem({
  icon,
  children,
  kbd,
  meta,
  checked,
  danger,
  disabled,
  onSelect,
  className,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  kbd?: string;
  meta?: React.ReactNode;
  // When defined the item is a radio item and shows a check mark.
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={cx("wb-mi", danger && "is-danger", className)}
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      disabled={disabled}
      onClick={onSelect}
    >
      {icon}
      <span className="wb-mi-label">{children}</span>
      {meta !== undefined ? <span className="wb-mi-meta">{meta}</span> : null}
      {kbd ? <span className="wb-kbd">{kbd}</span> : null}
      {checked !== undefined ? <Check className="wb-mi-check" /> : null}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="wb-msep" role="separator" />;
}

export function MenuHeader({ children }: { children: React.ReactNode }) {
  return <div className="wb-mhead">{children}</div>;
}

// ---------- persisted per-viewer flag ----------
export function usePersistentFlag(key: string, initial: boolean): [boolean, (next: boolean) => void] {
  const [value, setValue] = useState(() => {
    try {
      const stored = window.localStorage.getItem(key);
      return stored === null ? initial : stored === "1";
    } catch {
      return initial;
    }
  });
  const update = (next: boolean) => {
    setValue(next);
    try {
      window.localStorage.setItem(key, next ? "1" : "0");
    } catch {
      // Private mode or blocked storage: keep the in-memory value.
    }
  };
  return [value, update];
}
