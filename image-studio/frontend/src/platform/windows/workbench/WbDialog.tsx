import { useId, useLayoutEffect, useRef } from "react";
import type React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import {
  beginBackdropPointerGesture,
  shouldDismissFromBackdropPointer,
  type BackdropPointerGesture,
} from "../../../components/common/modalBackdrop";
import { cx, wbLayer } from "./wbPrimitives";
import "./wb-dialog.css";

// Open dialogs, oldest first. Only the newest one answers Escape.
const dialogStack: number[] = [];
let nextDialogId = 1;

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",");

function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => element.getClientRects().length > 0);
}

export type WbDialogProps = {
  open: boolean;
  // Called for Escape, a click on the dim backdrop and the header close button.
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  // Small accent tile left of the title.
  icon?: React.ReactNode;
  // Accessible name when there is no visible title (bare dialogs).
  ariaLabel?: string;
  // Id of the element that names a bare dialog.
  labelledBy?: string;
  // Card width / fixed height in px. Without a height the card grows with its
  // content up to the window height and the body scrolls.
  width?: number;
  height?: number;
  // Right-aligned footer buttons (primary first, Windows order) and optional
  // left-aligned footer content.
  footer?: React.ReactNode;
  footerStart?: React.ReactNode;
  // No header/body/footer chrome: children fill the card (settings layout).
  bare?: boolean;
  // "window": grey window background for card lists. Default "card": white.
  surface?: "card" | "window";
  // Close when the dim backdrop is clicked. Default true.
  dismissible?: boolean;
  // Show the header close button. Default true.
  closeButton?: boolean;
  role?: "dialog" | "alertdialog";
  className?: string;
  bodyClassName?: string;
  children?: React.ReactNode;
};

// Centered Windows dialog in the workbench layer: dims the window, traps Tab,
// focuses [data-autofocus] (or the card) on open and gives focus back on close.
// A control that handles Escape itself (clearing a search, cancelling an
// inline rename) calls event.stopPropagation() or preventDefault() so the
// dialog stays open.
export function WbDialog(props: WbDialogProps) {
  if (!props.open || typeof document === "undefined") return null;
  return <WbDialogCard {...props} />;
}

function WbDialogCard({
  onClose,
  title,
  subtitle,
  icon,
  ariaLabel,
  labelledBy,
  width,
  height,
  footer,
  footerStart,
  bare,
  surface = "card",
  dismissible = true,
  closeButton = true,
  role = "dialog",
  className,
  bodyClassName,
  children,
}: WbDialogProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<BackdropPointerGesture | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const titleId = useId();

  useLayoutEffect(() => {
    const id = nextDialogId++;
    dialogStack.push(id);
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const card = cardRef.current;
    if (card) {
      const preferred = card.querySelector<HTMLElement>("[data-autofocus]");
      (preferred ?? card).focus({ preventScroll: true });
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Escape while an IME is composing only cancels the composition.
      if (event.isComposing || event.keyCode === 229) return;
      if (dialogStack[dialogStack.length - 1] !== id) return;
      // The shared Modal always sits above workbench dialogs and closes itself.
      if (document.querySelector("body > .app-modal-backdrop")) return;
      // So does the shared right-click menu (it listens on document too, so
      // it cannot stop this listener): the first Escape only closes the menu.
      if (document.querySelector("body > .context-menu")) return;
      event.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const index = dialogStack.indexOf(id);
      if (index >= 0) dialogStack.splice(index, 1);
      if (previous && previous.isConnected && previous !== document.body) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  const onCardKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || event.defaultPrevented) return;
    const card = cardRef.current;
    // Keys from a flyout opened inside the dialog bubble here through React.
    if (!card || !card.contains(event.target as Node)) return;
    const items = focusableIn(card);
    if (items.length === 0) {
      event.preventDefault();
      card.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === card)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const style = {
    ...(width ? { "--wb-dlg-w": `${width}px` } : null),
    ...(height ? { "--wb-dlg-h": `${height}px` } : null),
  } as React.CSSProperties;
  const named = !ariaLabel && (labelledBy || title);

  return createPortal(
    <div
      className="wb-scrim"
      onPointerDown={(event) => {
        gestureRef.current = beginBackdropPointerGesture(event.pointerId, event.target === event.currentTarget);
      }}
      onPointerUp={(event) => {
        const dismiss = shouldDismissFromBackdropPointer(gestureRef.current, event.pointerId, event.target === event.currentTarget);
        gestureRef.current = null;
        if (dismiss && dismissible) onCloseRef.current();
      }}
      onPointerCancel={() => {
        gestureRef.current = null;
      }}
    >
      <div
        ref={cardRef}
        className={cx("wb-dlg", bare && "is-bare", surface === "window" && "is-window", !!height && "has-h", className)}
        role={role}
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={named ? labelledBy ?? titleId : undefined}
        tabIndex={-1}
        style={style}
        onKeyDown={onCardKeyDown}
      >
        {bare ? children : (
          <>
            {title || subtitle || closeButton ? (
              <header className={cx("wb-dlg-head", !title && "is-empty")}>
                {icon ? <span className="wb-dlg-icon" aria-hidden="true">{icon}</span> : null}
                <div className="wb-dlg-titles">
                  {title ? <h2 id={titleId} className="wb-dlg-title">{title}</h2> : null}
                  {subtitle ? <p className="wb-dlg-sub">{subtitle}</p> : null}
                </div>
                {closeButton ? (
                  <button type="button" className="wb-icon-btn wb-dlg-x" aria-label="关闭" data-tip="关闭|Esc" onClick={() => onCloseRef.current()}>
                    <X />
                  </button>
                ) : null}
              </header>
            ) : null}
            <div className={cx("wb-dlg-body wb-scroll", bodyClassName)}>{children}</div>
            {footer || footerStart ? (
              <footer className="wb-dlg-foot">
                {footerStart ? <div className="wb-dlg-foot-start">{footerStart}</div> : null}
                <div className="wb-dlg-foot-end">{footer}</div>
              </footer>
            ) : null}
          </>
        )}
      </div>
    </div>,
    wbLayer(),
  );
}
