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
};

type UIConfirmHandler = (request: UIConfirmRequest) => Promise<boolean>;

let handler: UIConfirmHandler | null = null;

/** 注册确认框，返回注销函数。后注册的覆盖先注册的。 */
export function registerUIConfirm(next: UIConfirmHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** 用户确认返回 true，取消返回 false。 */
export function requestUIConfirm(request: UIConfirmRequest): Promise<boolean> {
  if (handler) return handler(request);
  const ask = (globalThis as { confirm?: (text: string) => boolean }).confirm;
  if (typeof ask !== "function") return Promise.resolve(true);
  const text = [request.title, request.message ?? ""].filter(Boolean).join("\n\n");
  return Promise.resolve(ask(text));
}
