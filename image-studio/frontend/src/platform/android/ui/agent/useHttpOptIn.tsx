import { useState } from "react";
import { cleanBaseURL, needsInsecureOptIn } from "../../../../lib/security";

// Remote http:// needs an explicit opt-in. The switch lives in a collapsed
// 「连接安全」 fold next to 「自定义请求头」 and opens by itself when a check
// fails because the opt-in is missing.
export function useHttpOptIn(baseURL: string, profile?: { baseURL: string; allowInsecureConnection?: boolean }) {
  const [choice, setChoice] = useState<{ url: string; checked: boolean }>();
  const [open, setOpen] = useState(false);
  const required = needsInsecureOptIn(baseURL);
  const saved = profile?.allowInsecureConnection === true && cleanBaseURL(profile.baseURL) === baseURL;
  const allowed = required && choice?.url === baseURL ? choice.checked : saved;
  const error = required && !allowed ? "这个地址是 HTTP，在「连接安全」里勾选「允许不安全连接」再试" : "";
  return {
    allowed,
    error,
    // Returns the blocking message, if any, and unfolds the switch so the user can see it.
    guard() {
      if (error) setOpen(true);
      return error;
    },
    control: required && (
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary style={{ cursor: "pointer" }}>连接安全 · {allowed ? "已允许 HTTP" : "未允许 HTTP"}</summary>
        <label className="isc-agent-check">
          <input type="checkbox" checked={allowed}
            onChange={(e) => setChoice({ url: baseURL, checked: e.target.checked })} />
          <span>允许不安全连接（HTTP）<small>这个地址不是 HTTPS。只在可信网络里用，API Key、提示词和图片可能被窃听或篡改。</small></span>
        </label>
      </details>
    ),
  };
}
