import { useState } from "react";
import { Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import { headerError, type CustomHeader } from "../lib/customHeaders";

export const headerHint = "有些中转要求带特定请求头才能用。会随这个渠道的生图、助手和测试连接一起发送。";
export const headerSummary = (rows?: CustomHeader[]) => rows?.length ? rows.length + " 个" : "未设置";

type Props = {
  rows?: CustomHeader[];
  onChange: (rows: CustomHeader[]) => void;
  platform?: "wb" | "android";
};

export function HeaderFields({ rows = [], onChange, platform }: Props) {
  const [visible, setVisible] = useState<number | null>(null);
  const error = headerError(rows);
  const wb = platform === "wb";
  const input = wb ? "wb-input" : platform === "android" ? "android-upstream-input" : "input";
  const button = wb ? "wb-icon-btn is-sm" : "focus-ring";
  const patch = (index: number, change: Partial<CustomHeader>) =>
    onChange(rows.map((row, i) => i === index ? { ...row, ...change } : row));
  return (
    <div style={{ display: "grid", gap: 10, padding: wb ? "14px 16px" : "10px 0" }}>
      {rows.map((row, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: wb ? "minmax(0, 2fr) minmax(0, 3fr) auto auto" : "minmax(0, 1.25fr) minmax(0, 1fr) auto auto", gap: 6, alignItems: "center" }}>
          <input className={input} aria-label="请求头名称" placeholder="名称" spellCheck={false} autoComplete="off"
            value={row.name} onChange={event => patch(i, { name: event.target.value })} />
          <input className={input} aria-label="请求头值" placeholder="值" spellCheck={false} autoComplete="new-password"
            type={visible === i ? "text" : "password"} value={row.value} onChange={event => patch(i, { value: event.target.value })} />
          <button className={button} type="button" aria-label={visible === i ? "隐藏请求头值" : "显示请求头值"}
            onClick={() => setVisible(visible === i ? null : i)}>
            {visible === i ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
          <button className={button} type="button" aria-label="移除请求头"
            onClick={() => { setVisible(null); onChange(rows.filter((_, index) => index !== i)); }}>
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      {error && <div role="alert" className={wb ? "wb-sc-d is-warn" : "text-danger"}>{error}</div>}
      {rows.some(row => /^(authorization|x-goog-api-key)$/i.test(row.name.trim())) &&
        <div className={wb ? "wb-sc-d" : "text-xs"}>自定义认证头会覆盖同名的默认认证头。</div>}
      <button type="button" className={wb ? "wb-btn is-sm" : "focus-ring"} style={{ justifySelf: "start", display: "flex", gap: 6, alignItems: "center" }}
        disabled={rows.length >= 20} onClick={() => onChange([...rows, { name: "", value: "" }])}>
        <Plus size={15} />添加请求头
      </button>
    </div>
  );
}

export function HeaderSection(props: Props) {
  return (
    <details>
      <summary style={{ cursor: "pointer" }}>自定义请求头 · {headerSummary(props.rows)}</summary>
      <p className="text-xs" style={{ marginTop: 8 }}>{headerHint}</p>
      <HeaderFields {...props} />
    </details>
  );
}
