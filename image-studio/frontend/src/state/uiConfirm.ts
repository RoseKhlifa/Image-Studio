// store 里的流程（花费超过上限、提示词变量会成倍出图这类）要先问用户一句时，走这里。
// 工作台挂载时注册它自己的确认框；没注册的平台退回系统 confirm；测试环境没有 confirm，直接放行。

export type UIConfirmRequest = {
  title: string;
  message?: string;
  // 默认「确定 / 取消」。
  confirmLabel?: string;
  cancelLabel?: string;
  // 红色确认按钮，焦点先落在取消上。
  danger?: boolean;
  // 可选的附加选项，比如「同时把原图移到回收站」。没有确认框界面的平台（退回系统
  // confirm）当它没勾过。
  checkbox?: {
    label: string;
    // 默认不勾。
    defaultChecked?: boolean;
    hint?: string;
  };
};

export type UIConfirmResult = {
  ok: boolean;
  // 附加选项有没有被勾上；没有这一项时固定为 false。
  checked: boolean;
};

type UIConfirmHandler = (request: UIConfirmRequest) => Promise<boolean | UIConfirmResult>;

let handler: UIConfirmHandler | null = null;

/** 注册确认框，返回注销函数。后注册的覆盖先注册的。 */
export function registerUIConfirm(next: UIConfirmHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

function asResult(value: boolean | UIConfirmResult): UIConfirmResult {
  if (typeof value === "boolean") return { ok: value, checked: false };
  return { ok: value.ok === true, checked: value.checked === true };
}

/** 用户确认返回 true，取消返回 false。 */
export function requestUIConfirm(request: UIConfirmRequest): Promise<boolean> {
  return requestUIConfirmResult(request).then((result) => result.ok);
}

/** 和 requestUIConfirm 一样，但顺带告诉调用方附加选项有没有勾上。 */
export function requestUIConfirmResult(request: UIConfirmRequest): Promise<UIConfirmResult> {
  if (handler) return Promise.resolve(handler(request)).then(asResult);
  const ask = (globalThis as { confirm?: (text: string) => boolean }).confirm;
  // 测试环境没有 confirm，直接放行；附加选项按没勾处理。
  if (typeof ask !== "function") return Promise.resolve({ ok: true, checked: false });
  const text = [request.title, request.message ?? ""].filter(Boolean).join("\n\n");
  return Promise.resolve({ ok: ask(text), checked: false });
}
