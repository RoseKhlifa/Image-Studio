import { useEffect, useMemo, useState } from "react";
import { Check, Columns3, Settings2 } from "lucide-react";
import { normalizeResolutionSelection, normalizeSizeSelection } from "../../../components/panel/sizeCapabilities";
import {
  COMPARE_MAX_PER_PROFILE,
  COMPARE_MAX_PROFILES,
  comparePerProfile,
  resolveCompareProfiles,
  toggleCompareProfileId,
} from "../../../lib/compareRun";
import { requestModelSlot } from "../../../lib/modelChoices";
import { keyringUserFor } from "../../../lib/profiles";
import { formatMoney, loadUpstreamPricing, priceOf } from "../../../lib/upstreamPricing";
import { priceTierForSize, upstreamHost, type UpstreamPriceTier } from "../../../lib/upstreamRuns";
import { useStudioFields } from "../../../state/useStudioFields";
import type { StudioState } from "../../../state/studioStore.types";
import type { UpstreamProfile } from "../../../types/domain";
import { GetStoredAPIKey } from "../../runtime/host";
import { cx, Flyout, Switch, useFlyout } from "./wbPrimitives";
import "./wb-save-dialogs.css";
import "./wb-compare.css";

// 生成按钮左边的「对比」：勾几个生图渠道，打开以后同一个提示词同时发给它们，
// 画布上一列一个渠道。开着时模型切换收起来，因为每个渠道用的是它自己的模型。
export function WbComposerCompare() {
  const { compareEnabled, compareProfileIds, profiles } = useStudioFields([
    "compareEnabled", "compareProfileIds", "profiles",
  ]);
  const flyout = useFlyout();
  const ready = resolveCompareProfiles(profiles, compareProfileIds).length;
  const short = compareEnabled && ready < 2;
  // 只有一个能用的渠道时对比无从谈起，先不占位置；开着的时候总要留个地方关掉它。
  const usable = profiles.filter((profile) => profile.baseURL.trim()).length;
  if (usable < 2 && !compareEnabled) return null;
  const tip = !compareEnabled
    ? "多渠道对比|同一个提示词同时发给几个渠道，看哪个出得好"
    : short
      ? "多渠道对比|至少勾选两个渠道，否则生成时会被拦下"
      : `多渠道对比|这次会同时发给 ${ready} 个渠道`;
  return (
    <>
      <button
        type="button"
        className={cx("wb-cmp-vs", compareEnabled && (short ? "is-warn" : "is-on"))}
        aria-label={compareEnabled ? `多渠道对比，已开，${ready} 个渠道` : "多渠道对比"}
        data-tip={tip}
        {...flyout.anchorProps}
      >
        <Columns3 className="wb-sm" aria-hidden="true" />
        <span>对比</span>
        {compareEnabled ? <span className="wb-num">{ready}</span> : null}
      </button>
      <Flyout
        anchorRef={flyout.anchorRef}
        open={flyout.open}
        onClose={flyout.close}
        side="top"
        align="end"
        role="dialog"
        ariaLabel="多渠道对比"
        className="wb-vs-fly"
      >
        <WbComparePanel onManage={flyout.close} />
      </Flyout>
    </>
  );
}

// 只在面板打开时挂载：这时才去凭据管理器里看各渠道有没有填 Key（只要有没有，不留 Key 本身）。
function useKeyPresence(profiles: readonly UpstreamProfile[], activeProfileId: string, activeKey: string): Record<string, boolean> {
  const [present, setPresent] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let alive = true;
    void Promise.all(profiles.map(async (profile): Promise<[string, boolean]> => {
      if (profile.id === activeProfileId) return [profile.id, !!activeKey.trim()];
      const key = await GetStoredAPIKey(keyringUserFor(profile.id)).catch(() => "");
      return [profile.id, !!String(key ?? "").trim()];
    })).then((entries) => {
      if (alive) setPresent(Object.fromEntries(entries));
    });
    return () => {
      alive = false;
    };
  }, [profiles, activeProfileId, activeKey]);
  return present;
}

// 单价按这个渠道实际会请求的尺寸档位查：提交时每个渠道按自己的能力换算尺寸，
// 设置里的尺寸它不一定支持。图生图跟随参考图比例时，档位就是选的分辨率。
function priceTierFor(
  profile: UpstreamProfile,
  state: Pick<StudioState, "mode" | "size" | "editAutoAspectResolution" | "customAspectRatios">,
): UpstreamPriceTier {
  const capability = { apiMode: profile.apiMode, requestPolicy: profile.requestPolicy, imageModelID: profile.imageModelID };
  if (state.mode === "edit" && state.editAutoAspectResolution !== "") {
    return priceTierForSize(normalizeResolutionSelection(state.editAutoAspectResolution || "1k", capability));
  }
  return priceTierForSize(normalizeSizeSelection(state.size, capability, state.customAspectRatios));
}

function WbComparePanel({ onManage }: { onManage: () => void }) {
  const {
    profiles, activeProfileId, apiKey, compareEnabled, compareProfileIds, batchCount,
    mode, size, editAutoAspectResolution, customAspectRatios,
    maskDataURL, strokes, setCompareEnabled, setCompareProfileIds, openUpstreamConfig,
  } = useStudioFields([
    "profiles", "activeProfileId", "apiKey", "compareEnabled", "compareProfileIds", "batchCount",
    "mode", "size", "editAutoAspectResolution", "customAspectRatios",
    "maskDataURL", "strokes", "setCompareEnabled", "setCompareProfileIds", "openUpstreamConfig",
  ]);
  const keys = useKeyPresence(profiles, activeProfileId, apiKey);
  const pricing = useMemo(() => loadUpstreamPricing(), []);
  const sizing = { mode, size, editAutoAspectResolution, customAspectRatios };
  const priceFor = (profile: UpstreamProfile) => priceOf(pricing, `profile:${profile.id}`, priceTierFor(profile, sizing));
  const per = comparePerProfile(batchCount);
  // 已经删掉的渠道不占名额。
  const picked = compareProfileIds.filter((id) => profiles.some((profile) => profile.id === id));
  const selected = resolveCompareProfiles(profiles, picked);
  const hasMask = !!maskDataURL || strokes.some((stroke) => !stroke.erase);
  const prices = selected.map(priceFor);
  const cost = selected.length >= 2 && prices.every((price) => price !== undefined)
    ? prices.reduce<number>((sum, price) => sum + (price ?? 0) * per, 0)
    : null;

  return (
    <div className="wb-vs">
      <div className="wb-vs-head">
        <div className="wb-vs-title">
          <b>多渠道对比</b>
          <span>同一个提示词同时发给勾选的渠道，画布上一列一个渠道。对比时不切备用上游。</span>
        </div>
        <Switch
          checked={compareEnabled}
          label="开启多渠道对比"
          disabled={!compareEnabled && selected.length < 2}
          onChange={setCompareEnabled}
        />
      </div>
      <div className="wb-vs-list">
        {profiles.length === 0 ? (
          <div className="wb-up-empty">还没有生图渠道，先在上游配置里新建。</div>
        ) : profiles.map((profile) => {
          const checked = picked.includes(profile.id);
          const noURL = !profile.baseURL.trim();
          const noKey = keys[profile.id] === false;
          const full = !checked && picked.length >= COMPARE_MAX_PROFILES;
          const noMask = hasMask && (profile.provider === "google" || profile.provider === "grok");
          const disabled = !checked && (noURL || noKey || full);
          const price = priceFor(profile);
          const tag = noURL
            ? { text: "未填写地址", warn: true }
            : noKey
              ? { text: "缺少密钥", warn: true }
              : noMask
                ? { text: "不支持蒙版", warn: true }
                : null;
          return (
            <label
              key={profile.id}
              className={cx("wb-check wb-vs-row", disabled && "is-off")}
              data-tip={full ? `最多对比 ${COMPARE_MAX_PROFILES} 个渠道` : undefined}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={() => setCompareProfileIds(toggleCompareProfileId(picked, profile.id))}
              />
              <span className="wb-check-box" aria-hidden="true"><Check /></span>
              <span className="wb-vs-main">
                <span className="wb-up-t">
                  {profile.name}
                  {profile.id === activeProfileId ? <span className="wb-vs-cur">当前</span> : null}
                </span>
                <span className="wb-up-m">
                  {[upstreamHost(profile.baseURL), requestModelSlot(profile).effective].filter(Boolean).join(" · ")}
                </span>
              </span>
              {tag ? (
                <span className={cx("wb-tag", tag.warn && "is-warn")}>{tag.text}</span>
              ) : price !== undefined ? (
                <span className="wb-vs-price wb-num">{formatMoney(price, pricing.currency)}/张</span>
              ) : <span />}
            </label>
          );
        })}
      </div>
      <div className="wb-vs-foot">
        <span className={cx("wb-vs-sum", selected.length < 2 && "is-warn")}>
          {selected.length < 2
            ? "至少勾选两个渠道"
            : `每个渠道 ${per} 张 · 共 ${selected.length * per} 张${cost !== null ? ` · 约 ${formatMoney(cost, pricing.currency)}` : ""}`}
        </span>
        <button
          type="button"
          className="wb-btn is-sm"
          data-tip={`每个渠道出几张跟着左边的「张数」，最多 ${COMPARE_MAX_PER_PROFILE} 张|渠道的地址、Key 和模型在上游配置里改`}
          onClick={() => {
            onManage();
            openUpstreamConfig("app");
          }}
        >
          <Settings2 className="wb-sm" aria-hidden="true" />
          <span className="wb-t">管理渠道</span>
        </button>
      </div>
    </div>
  );
}
