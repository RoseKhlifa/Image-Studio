import { useEffect, useSyncExternalStore } from "react";
import type React from "react";
import { WbDialog } from "./WbDialog";
import { cx } from "./wbPrimitives";

export type WbConfirmOptions = {
  title: string;
  message?: React.ReactNode;
  // Defaults: 确定 / 取消.
  confirmLabel?: string;
  cancelLabel?: string;
  // Red confirm button; focus starts on Cancel.
  danger?: boolean;
};

type ConfirmRequest = WbConfirmOptions & { id: number; resolve: (ok: boolean) => void };

let queue: ConfirmRequest[] = [];
let lastId = 0;
let hostCount = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function head(): ConfirmRequest | null {
  return queue[0] ?? null;
}
function settle(ok: boolean) {
  const [first, ...rest] = queue;
  if (!first) return;
  queue = rest;
  emit();
  first.resolve(ok);
}

// Workbench replacement for window.confirm: resolves true when the user
// confirms, false on Cancel or Escape. Requests queue up one at a time.
export function wbConfirm(options: WbConfirmOptions): Promise<boolean> {
  if (hostCount === 0) {
    // No workbench mounted (tests, other platforms): fall back to the native box.
    const text = [options.title, typeof options.message === "string" ? options.message : ""].filter(Boolean).join("\n\n");
    return Promise.resolve(window.confirm(text));
  }
  return new Promise((resolve) => {
    lastId += 1;
    queue = [...queue, { ...options, id: lastId, resolve }];
    emit();
  });
}

// Mounted once by the workbench.
export function WbConfirmHost() {
  const request = useSyncExternalStore(subscribe, head, head);

  useEffect(() => {
    hostCount += 1;
    return () => {
      hostCount -= 1;
      if (hostCount > 0) return;
      const pending = queue;
      queue = [];
      emit();
      for (const item of pending) item.resolve(false);
    };
  }, []);

  if (!request) return null;
  return (
    <WbDialog
      key={request.id}
      open
      onClose={() => settle(false)}
      title={request.title}
      width={420}
      role="alertdialog"
      closeButton={false}
      dismissible={false}
      footer={(
        <>
          <button
            type="button"
            className={cx("wb-btn-primary is-plain", request.danger && "is-danger")}
            data-autofocus={request.danger ? undefined : ""}
            onClick={() => settle(true)}
          >
            {request.confirmLabel ?? "确定"}
          </button>
          <button type="button" className="wb-btn" data-autofocus={request.danger ? "" : undefined} onClick={() => settle(false)}>
            {request.cancelLabel ?? "取消"}
          </button>
        </>
      )}
    >
      {request.message ? <div className="wb-confirm-msg">{request.message}</div> : null}
    </WbDialog>
  );
}
