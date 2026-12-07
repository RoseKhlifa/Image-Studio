import { useMemo } from "react";
import { ArrowLeftRight } from "lucide-react";
import { requestModelSlot } from "../../../lib/modelChoices";
import { priceTierForRun } from "../../../lib/runCost";
import { formatMoney, loadUpstreamPricing, priceOf } from "../../../lib/upstreamPricing";
import { upstreamHost } from "../../../lib/upstreamRuns";
import { retryProfileCandidates, retryWithProfile } from "../../../state/retryWithProfile";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import type { StudioState } from "../../../state/studioStore.types";
import type { UpstreamProfile } from "../../../types/domain";
import { useRetryProfileChoices } from "./useRetryProfileChoices";
import { Flyout, MenuItem, cx, useFlyout } from "./wbPrimitives";
import "./wb-spend.css";

// 出错提示条上「重试」旁边的「换渠道重试」：挑另一个渠道，用它把上一次请求原样再发一次。
// 只这一次用它：当前选中的渠道不变，也不走备用上游。
const RETRY_FIELDS = [
  "profiles", "activeProfileId", "apiKey",
  "mode", "size", "editAutoAspectResolution", "customAspectRatios",
] as const satisfies ReadonlyArray<keyof StudioState>;

export function WbRetryProfiles() {
  const { profiles, activeProfileId } = useStudioFields(["profiles", "activeProfileId"]);
  const flyout = useFlyout();
  const candidates = retryProfileCandidates(profiles, activeProfileId);
  // 没有别的能出图的渠道时不占位置。
  if (candidates.length === 0) return null;
  return (
    <>
      <button
        type="button"
        className="wb-btn is-sm"
        data-tip="换渠道重试|挑另一个渠道，用同一套参数再发一次"
        {...flyout.anchorProps}
      >
        <ArrowLeftRight className="wb-sm" />
        换渠道重试
      </button>
      <Flyout
        anchorRef={flyout.anchorRef}
        open={flyout.open}
        onClose={flyout.close}
        side="bottom"
        align="end"
        role="menu"
        ariaLabel="换渠道重试"
        className="wb-rty-fly"
      >
        <WbRetryProfileList onPicked={flyout.close} />
      </Flyout>
    </>
  );
}

// 面板里的渠道列表：只在面板打开时挂载，这时才去看各渠道有没有填 Key。
function WbRetryProfileList({ onPicked }: { onPicked: () => void }) {
  const state = useStudioFields(RETRY_FIELDS);
  const { profiles, activeProfileId, apiKey } = state;
  const { candidates, keys } = useRetryProfileChoices(profiles, activeProfileId, apiKey);
  const pricing = useMemo(() => loadUpstreamPricing(), []);
  const sizing = {
    mode: state.mode,
    size: state.size,
    editAutoAspectResolution: state.editAutoAspectResolution,
    customAspectRatios: state.customAspectRatios,
  };

  function priceFor(profile: UpstreamProfile): number | undefined {
    const capability = { apiMode: profile.apiMode, requestPolicy: profile.requestPolicy, imageModelID: profile.imageModelID };
    return priceOf(pricing, `profile:${profile.id}`, priceTierForRun(capability, sizing));
  }

  return (
    <>
      <div className="wb-rty-head">
        <b>换一个渠道再发一次</b>
        <span>同样的提示词、源图和参数。只这一次用它，当前渠道不变。</span>
      </div>
      {candidates.map((profile) => {
        const noKey = keys[profile.id] === false;
        const price = priceFor(profile);
        const sub = [upstreamHost(profile.baseURL), requestModelSlot(profile).effective].filter(Boolean).join(" · ");
        return (
          <MenuItem
            key={profile.id}
            className="wb-rty-i"
            meta={noKey
              ? <span className="wb-tag is-warn">缺少密钥</span>
              : price !== undefined
                ? <span className={cx("wb-num")}>{formatMoney(price, pricing.currency)}/张</span>
                : undefined}
            onSelect={() => {
              onPicked();
              void retryWithProfile(useStudioStore, profile.id);
            }}
          >
            <span className="wb-rty-n">{profile.name.trim() || "未命名渠道"}</span>
            {sub ? <span className="wb-rty-s">{sub}</span> : null}
          </MenuItem>
        );
      })}
    </>
  );
}
