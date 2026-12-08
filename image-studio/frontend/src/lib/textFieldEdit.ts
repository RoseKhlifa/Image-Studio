// 用浏览器自己的编辑命令换掉整个输入框的内容。跟手动全选再输入或删除一样，
// 这一步会进输入框的撤销记录，Ctrl+Z 能撤回；直接改 value 或者只改 store 都做不到。
// execCommand 已经标了弃用，但 WebView2、WKWebView 和 WebKitGTK 都还支持。
// 返回 false 表示没改成（不支持、输入框被禁用之类），调用方要自己改 store。

type EditableField = {
  value: string;
  focus: () => void;
  select: () => void;
  ownerDocument: Pick<Document, "execCommand"> | null;
};

export function replaceFieldText(field: EditableField, text: string): boolean {
  const doc = field.ownerDocument;
  if (!doc || typeof doc.execCommand !== "function") return false;
  field.focus();
  field.select();
  let applied = false;
  try {
    applied = text === ""
      ? doc.execCommand("delete", false)
      : doc.execCommand("insertText", false, text);
  } catch {
    applied = false;
  }
  // 输入框会把 \r\n 存成 \n，按存进去的样子比。
  return applied && field.value === text.replace(/\r\n?/g, "\n");
}
