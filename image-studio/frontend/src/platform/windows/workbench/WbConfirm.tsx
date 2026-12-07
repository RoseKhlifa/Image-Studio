import { useEffect, useState, useSyncExternalStore } from "react";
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
  // 可选的附加选项，比如「同时把原图移到回收站」。默认不勾。
  checkbox?: {
    label: string;
    defaultChecked?: boolean;
    hint?: string;
  };
};

export type WbConfirmResult = {
  ok: boolean;
  // 附加选项有没有勾上；没有这一项时固定为 false。
  checked: boolean;
};

type ConfirmRequest = WbConfirmOptions & { id: number; resolve: (result: WbConfirmResult) => void };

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
function settle(ok: boolean, checked = false) {
  const [first, ...rest] = queue;
  if (!first) return;
  queue = rest;
  emit();
  first.resolve({ ok, checked });
}

// Workbench replacement for window.confirm: resolves true when the user
// confirms, false on Cancel or Escape. Requests queue up one at a time.
// 带附加选项时用 wbConfirmWithResult 才能读到勾选状态。
export function wbConfirm(options: WbConfirmOptions): Promise<boolean> {
  return wbConfirmWithResult(options).then((result) => result.ok);
}

export function wbConfirmWithResult(options: WbConfirmOptions): Promise<WbConfirmResult> {
  if (hostCount === 0) {
    // No workbench mounted (tests, other platforms): fall back to the native box.
    const text = [options.title, typeof options.message === "string" ? options.message : ""].filter(Boolean).join("\n\n");
    return Promise.resolve({ ok: window.confirm(text), checked: false });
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
      for (const item of pending) item.resolve({ ok: false, checked: false });
    };
  }, []);

  if (!request) return null;
  return <WbConfirmDialog key={request.id} request={request} />;
}

// 单独一层组件：勾选框的状态跟着这一次请求走，下一个请求重新开始。
function WbConfirmDialog({ request }: { request: ConfirmRequest }) {
  const [checked, setChecked] = useState(request.checkbox?.defaultChecked === true);

  return (
    <WbDialog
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
            onClick={() => settle(true, checked)}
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
      {request.checkbox ? (
        <label className="wb-confirm-opt">
          <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
          <span>
            {request.checkbox.label}
            {request.checkbox.hint ? <span className="wb-hint">{request.checkbox.hint}</span> : null}
          </span>
        </label>
      ) : null}
    </WbDialog>
  );
}
