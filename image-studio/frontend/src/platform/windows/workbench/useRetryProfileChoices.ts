import { useEffect, useMemo, useState } from "react";
import { keyringUserFor } from "../../../lib/profiles";
import { retryProfileCandidates } from "../../../state/retryWithProfile";
import type { UpstreamProfile } from "../../../types/domain";
import { GetStoredAPIKey } from "../../runtime/host";

/**
 * 「换渠道重试」面板里列哪些渠道、各自有没有填 Key。只在面板打开时用：这时才去
 * 凭据管理器里看各渠道有没有 Key（只要有没有，不留 Key 本身）。
 */
export function useRetryProfileChoices(
  profiles: readonly UpstreamProfile[],
  activeProfileId: string,
  activeKey: string,
): { candidates: UpstreamProfile[]; keys: Record<string, boolean> } {
  // 一定要记住这份列表：下面的 effect 按它的引用决定要不要重新读 Key。每次渲染都
  // 新建一份的话，读完 Key 一更新又读一遍，面板开着就一直在读凭据管理器。
  const candidates = useMemo(
    () => retryProfileCandidates(profiles, activeProfileId),
    [profiles, activeProfileId],
  );
  const [keys, setKeys] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let alive = true;
    void Promise.all(candidates.map(async (profile): Promise<[string, boolean]> => {
      if (profile.id === activeProfileId) return [profile.id, !!activeKey.trim()];
      const key = await GetStoredAPIKey(keyringUserFor(profile.id)).catch(() => "");
      return [profile.id, !!String(key ?? "").trim()];
    })).then((entries) => {
      if (alive) setKeys(Object.fromEntries(entries));
    });
    return () => {
      alive = false;
    };
  }, [candidates, activeProfileId, activeKey]);
  return { candidates, keys };
}
