import { useState } from "react";
import { cleanBaseURL, needsInsecureOptIn } from "../../../../lib/security";

export function useHttpOptIn(baseURL: string, profile?: { baseURL: string; allowInsecureConnection?: boolean }) {
  const [choice, setChoice] = useState<{ url: string; checked: boolean }>();
  const required = needsInsecureOptIn(baseURL);
  const saved = profile?.allowInsecureConnection === true && cleanBaseURL(profile.baseURL) === baseURL;
  const allowed = required && choice?.url === baseURL ? choice.checked : saved;
  return {
    allowed,
    error: required && !allowed ? "这个地址是 HTTP，勾选下面的「允许不安全连接」再试" : "",
    control: required && (
      <label className="isc-agent-check">
        <input type="checkbox" checked={allowed}
          onChange={(e) => setChoice({ url: baseURL, checked: e.target.checked })} />
        <span>允许不安全连接（HTTP）<small>这个地址不是 HTTPS。只在可信网络里用，API Key、提示词和图片可能被窃听或篡改。</small></span>
      </label>
    ),
  };
}
