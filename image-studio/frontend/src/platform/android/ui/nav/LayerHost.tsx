import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Modal, ModalRegistration } from "../../../../components/common/Modal";
import { registerUIConfirm, type UIConfirmRequest, type UIConfirmResult } from "../../../../state/uiConfirm";
import { useChat, type Nav } from "../contracts";
import { captureEscape } from "./back";
import { bindViewport } from "./viewport";
import "./layers.css";

function focusInside(node: HTMLElement) {
  if (node.contains(document.activeElement)) return;
  const target = node.querySelector<HTMLElement>("[data-isc-focus]")
    ?? node.querySelector<HTMLElement>("button:not(:disabled), [href], [tabindex='0']") ?? node;
  if (target === node) node.tabIndex = -1;
  target.focus({ preventScroll: true });
}

function modalRegistry(portal: HTMLElement, register: Nav["register"]) {
  type Dialog = {
    id: string; parent: string | null; node: HTMLElement; dismiss: () => void;
    trigger: Element | null; remove: () => void;
  };
  const dialogs: Dialog[] = [];
  function sync() {
    const top = dialogs.at(-1);
    const base = portal.previousElementSibling as HTMLElement;
    base.inert = !!top;
    dialogs.forEach(({ node }, index) => {
      node.inert = node !== top?.node;
      node.style.zIndex = String(index + 1);
    });
  }
  function mount(id: string, parent: string | null, node: HTMLElement, dismiss: () => void) {
    const dialog: Dialog = { id, parent, node, dismiss, trigger: document.activeElement, remove: () => {} };
    // Layout effects run child-first. Insert a simultaneously mounted parent
    // below its first child, keeping portal siblings in their mount order.
    const child = dialogs.findIndex(item => item.parent === id);
    const index = child < 0 ? dialogs.length : child;
    if (child >= 0) {
      dialog.trigger = dialogs[child].trigger;
      dialogs[child].trigger = node;
    }
    dialogs.splice(index, 0, dialog);
    for (const item of dialogs.slice(index)) {
      item.remove();
      item.remove = register(item.id, item.dismiss, () => item.node.isConnected);
    }
    sync();
    focusInside(dialogs[dialogs.length - 1].node);
    return () => {
      const position = dialogs.indexOf(dialog);
      if (position < 0) return;
      dialog.remove();
      dialogs.splice(position, 1);
      sync();
      if (position !== dialogs.length) return;
      if (dialog.trigger instanceof HTMLElement) dialog.trigger.focus({ preventScroll: true });
      const top = dialogs.at(-1);
      if (top) focusInside(top.node);
    };
  }
  return { portal, register: mount };
}

type Pending = { id: number; request: UIConfirmRequest; resolve: (result: UIConfirmResult) => void };

function Confirmations() {
  const sequence = useRef(0);
  const queue = useRef<Pending[]>([]);
  const [current, setCurrent] = useState<Pending>();
  const checkbox = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const unregister = registerUIConfirm(request => new Promise<UIConfirmResult>(resolve => {
      queue.current.push({ id: ++sequence.current, request, resolve });
      setCurrent(queue.current[0]);
    }));
    return () => {
      unregister();
      queue.current.splice(0).forEach(item => item.resolve({ ok: false, checked: false }));
    };
  }, []);
  if (!current) return null;
  const { request } = current;
  function finish(ok: boolean) {
    if (!current || queue.current[0] !== current) return;
    queue.current.shift();
    current.resolve({ ok, checked: !!checkbox.current?.checked });
    setCurrent(queue.current[0]);
  }
  return <Modal key={current.id} open onClose={() => finish(false)} title={request.title} width={420}>
    <p className="isc-confirm-message">{request.message}</p>
    {request.checkbox && <label className="isc-confirm-option">
      <input type="checkbox" ref={checkbox} defaultChecked={request.checkbox.defaultChecked} />
      {request.checkbox.label} {request.checkbox.hint}
    </label>}
    <div className="isc-confirm-buttons">
      <button className="isc-btn" data-tone="plain" data-isc-focus onClick={() => finish(false)}>{request.cancelLabel ?? "取消"}</button>
      <button className="isc-btn" data-tone="solid" data-danger={request.danger} onClick={() => finish(true)}>{request.confirmLabel ?? "确定"}</button>
    </div>
  </Modal>;
}

export function LayerHost({ children }: { children: ReactNode }) {
  const { nav, bridge } = useChat();
  const base = useRef<HTMLDivElement>(null);
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  const registry = useMemo(() => portal && modalRegistry(portal, nav.register), [portal, nav.register]);
  useLayoutEffect(bindViewport, []);
  useLayoutEffect(() => bridge.bind(nav.back), [bridge, nav.back]);
  useLayoutEffect(() => captureEscape(nav.back), [nav.back]);
  useLayoutEffect(() => {
    if (!nav.layer || !base.current) return;
    const trigger = document.activeElement;
    const background = base.current.querySelectorAll<HTMLElement>(".isc-shell > .isc-main, .isc-shell > .isc-side");
    background.forEach(node => { node.inert = true; });
    const layer = base.current.querySelector<HTMLElement>(".isc-drawer, .isc-sheet, [role='dialog']");
    if (layer) focusInside(layer);
    return () => {
      background.forEach(node => { node.inert = false; });
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, [nav.layer, portal]);
  return <div className="isc-viewport">
    <div ref={base} className="isc-base">
      {registry && <ModalRegistration.Provider value={registry}>
        {children}
        <Confirmations />
      </ModalRegistration.Provider>}
    </div>
    <div ref={setPortal} className="isc-portals" />
  </div>;
}
