import { createContext, useContext, useId, useLayoutEffect, ReactNode, Ref, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { usePlatform } from "../../platform/context";
import {
  beginBackdropPointerGesture,
  shouldDismissFromBackdropPointer,
  type BackdropPointerGesture,
} from "./modalBackdrop";

export const ModalRegistration = createContext<{
  portal: HTMLElement;
  register: (id: string, parent: string | null, node: HTMLElement, dismiss: () => void) => () => void;
} | null>(null);
const ParentModal = createContext<string | null>(null);

// 居中 modal:点击背景 / Esc 关闭。
export function Modal({
  open, onClose, title, children, width = 480, backdropClassName = "", cardClassName = "", headerClassName = "", bodyClassName = "", bodyRef,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  width?: number;
  backdropClassName?: string;
  cardClassName?: string;
  headerClassName?: string;
  bodyClassName?: string;
  bodyRef?: Ref<HTMLDivElement>;
}) {
  const { isAndroidPhone, usesFluentUI, usesAppleUI } = usePlatform();
  const backdropPointerGesture = useRef<BackdropPointerGesture | null>(null);
  const registry = useContext(ModalRegistration);
  const parent = useContext(ParentModal);
  const id = useId();
  const backdrop = useRef<HTMLDivElement>(null);
  const latest = useRef(onClose);
  useLayoutEffect(() => { latest.current = onClose; }, [onClose]);
  useLayoutEffect(() => {
    if (open && registry && backdrop.current) {
      return registry.register(id, parent, backdrop.current, () => latest.current());
    }
  }, [open, registry, id, parent]);
  useEffect(() => {
    if (!open || registry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, registry]);

  if (!open) return null;
  const modal = (
    <div
      ref={backdrop}
      className={`app-modal-backdrop ${isAndroidPhone ? "app-modal-backdrop-phone" : "app-modal-backdrop-desktop"} ${backdropClassName}`}
      onPointerDownCapture={(event) => {
        backdropPointerGesture.current = beginBackdropPointerGesture(
          event.pointerId,
          event.target === event.currentTarget,
        );
      }}
      onPointerUpCapture={(event) => {
        const shouldClose = shouldDismissFromBackdropPointer(
          backdropPointerGesture.current,
          event.pointerId,
          event.target === event.currentTarget,
        );
        backdropPointerGesture.current = null;
        if (shouldClose) onClose();
      }}
      onPointerCancelCapture={() => {
        backdropPointerGesture.current = null;
      }}
    >
      <div
        style={{ width }}
        role="dialog"
        aria-modal="true"
        aria-label={title ?? "弹窗"}
        onClick={(e) => e.stopPropagation()}
        className={`app-modal-card ${usesAppleUI ? "liquid-glass-panel" : ""} ${isAndroidPhone ? "app-modal-card-phone" : "app-modal-card-desktop"} ${usesFluentUI ? "app-modal-card-windows" : ""} ${cardClassName}`}
      >
        {title && (
          <div className={`app-modal-header ${isAndroidPhone ? "app-modal-header-phone" : "app-modal-header-desktop"} ${headerClassName}`}>
            <h3 className="m-0 text-[15px] font-semibold tracking-[-0.01em] text-zinc-900 dark:text-zinc-100">{title}</h3>
            <button
              onClick={onClose}
              title="关闭 (Esc)"
              className={`-mr-1 p-1.5 text-zinc-500 hover:bg-black/[0.05] hover:text-zinc-900 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100 ${usesFluentUI ? "rounded-[8px]" : "rounded-full"}`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <div ref={bodyRef} className={`modal-scroll-body app-modal-body ${isAndroidPhone ? "app-modal-body-phone" : "app-modal-body-desktop"} ${bodyClassName}`}>{children}</div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return modal;
  if (registry) return createPortal(<ParentModal.Provider value={id}>{modal}</ParentModal.Provider>, registry.portal);
  return createPortal(modal, document.body);
}
