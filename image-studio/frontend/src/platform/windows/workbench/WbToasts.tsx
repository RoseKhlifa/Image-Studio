import { CheckCircle2, CircleX, Info, TriangleAlert, X } from "lucide-react";
import type React from "react";
import { useStudioStore } from "../../../state/studioStore";
import type { Toast } from "../../../types/domain";

// The workbench does not render the global ToastContainer; toasts stack at the
// top of the canvas instead, above the portaled dialogs (see wb-canvas.css).
const TOAST_ICONS: Record<Toast["kind"], React.ReactNode> = {
  success: <CheckCircle2 className="is-success" />,
  info: <Info className="is-info" />,
  warn: <TriangleAlert className="is-warn" />,
  error: <CircleX className="is-error" />,
};

export function WbToasts() {
  const toasts = useStudioStore((state) => state.toasts);
  const dismissToast = useStudioStore((state) => state.dismissToast);

  // The live region stays mounted even when empty, so screen readers announce
  // the first toast that lands in it.
  return (
    <div className="wb-toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className="wb-toast" role="status">
          {TOAST_ICONS[toast.kind] ?? TOAST_ICONS.info}
          <span className="wb-toast-msg" onClick={() => dismissToast(toast.id)}>{toast.text}</span>
          {toast.action ? (
            <button
              type="button"
              className="wb-btn is-sm"
              onClick={() => {
                toast.action?.onClick();
                dismissToast(toast.id);
              }}
            >
              {toast.action.label}
            </button>
          ) : null}
          <button type="button" className="wb-icon-btn is-sm" aria-label="关闭通知" onClick={() => dismissToast(toast.id)}>
            <X className="wb-xs" />
          </button>
        </div>
      ))}
    </div>
  );
}
