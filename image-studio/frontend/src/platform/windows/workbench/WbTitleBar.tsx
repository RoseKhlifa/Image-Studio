import { useRef, useState } from "react";
import type React from "react";
import { Activity, ChevronDown, LoaderCircle, Monitor, Moon, Plus, RefreshCw, Settings, Sun, WandSparkles, X } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { aiChannelUnavailableReason, aiTextModelOf, canServeAI, describeAIChannel } from "../../../lib/profiles";
import type { ThemeMode } from "../../../types/domain";
import { newTabShortcutLabel } from "../../index";
import { Flyout, MenuHeader, MenuItem, cx, useFlyout } from "./wbPrimitives";

// ---------- workspace tabs ----------
export function WbWorkspaceTabs() {
  const { workspaces, activeWorkspaceId, newWorkspace, switchWorkspace, closeWorkspace, renameWorkspace } = useStudioFields([
    "workspaces", "activeWorkspaceId", "newWorkspace", "switchWorkspace", "closeWorkspace", "renameWorkspace",
  ]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);

  function commitRename() {
    if (editingId) renameWorkspace(editingId, draft.trim() || "未命名");
    setEditingId(null);
  }

  function onWheel(event: React.WheelEvent<HTMLDivElement>) {
    const list = listRef.current;
    if (!list || list.scrollWidth <= list.clientWidth + 1 || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    list.scrollLeft += event.deltaY;
  }

  return (
    <div className="wb-tabs" ref={listRef} role="tablist" aria-label="标签页" onWheel={onWheel}>
      {workspaces.length > 1 ? workspaces.map((workspace) => {
        const active = workspace.id === activeWorkspaceId;
        const running = workspace.runningJobIds.length;
        return (
          <div key={workspace.id} className={cx("wb-tab", active && "is-active")}>
            {editingId === workspace.id ? (
              <div className="wb-tab-main">
                <input
                  className="wb-tab-input"
                  value={draft}
                  autoFocus
                  aria-label="标签名称"
                  onChange={(event) => setDraft(event.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitRename();
                    if (event.key === "Escape") setEditingId(null);
                  }}
                />
              </div>
            ) : (
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="wb-tab-main"
                data-tip={`${workspace.name}|双击重命名，中键关闭`}
                onClick={() => switchWorkspace(workspace.id)}
                onDoubleClick={() => {
                  setEditingId(workspace.id);
                  setDraft(workspace.name);
                }}
                onAuxClick={(event) => {
                  if (event.button === 1) closeWorkspace(workspace.id);
                }}
              >
                <span className="wb-tab-label">{workspace.name}</span>
                {running > 0 ? <span className="wb-run-dot" aria-label={`运行中 ${running}`} /> : null}
              </button>
            )}
            <button type="button" className="wb-tab-x" aria-label={`关闭 ${workspace.name}`} onClick={() => closeWorkspace(workspace.id)}>
              <X className="wb-xs" />
            </button>
          </div>
        );
      }) : null}
      <button type="button" className="wb-icon-btn is-sm wb-tab-new" aria-label="新建标签页" data-tip={`新建标签页|${newTabShortcutLabel}`} onClick={() => newWorkspace()}>
        <Plus className="wb-sm" />
      </button>
    </div>
  );
}

// ---------- right side: upstream, theme, settings ----------
const THEME_OPTIONS: Array<{ value: ThemeMode; label: string; icon: React.ReactNode }> = [
  { value: "system", label: "跟随系统", icon: <Monitor /> },
  { value: "light", label: "浅色", icon: <Sun /> },
  { value: "dark", label: "深色", icon: <Moon /> },
];

function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  }
}

export function WbTitleActions() {
  return (
    <div className="wb-tb-right">
      <WbUpstreamPill />
      <WbStatsButton />
      <WbThemeButton />
      <WbSettingsButton />
    </div>
  );
}

function WbStatsButton() {
  const openUpstreamStats = useStudioStore((state) => state.openUpstreamStats);
  return (
    <button type="button" className="wb-icon-btn" aria-label="上游统计" data-tip="上游统计|成功率、耗时、花费和每个请求" onClick={openUpstreamStats}>
      <Activity />
    </button>
  );
}

function WbUpstreamPill() {
  const {
    profiles, activeProfileId, aiProfileId, apiKey, baseURL, imageModelID, isTestingKey,
    setActiveProfile, setAIProfile, testAPIKey, openUpstreamConfig, openUpstreamStats, pushToast,
  } = useStudioFields([
    "profiles", "activeProfileId", "aiProfileId", "apiKey", "baseURL", "imageModelID", "isTestingKey",
    "setActiveProfile", "setAIProfile", "testAPIKey", "openUpstreamConfig", "openUpstreamStats", "pushToast",
  ]);
  const flyout = useFlyout();
  const active = profiles.find((profile) => profile.id === activeProfileId) ?? null;
  // AI 渠道：单独指定的那条，或者跟随生图渠道（Google / Grok 跟不了）。
  const aiChannel = describeAIChannel(profiles, aiProfileId, activeProfileId);
  const explicitAIId = aiChannel.kind === "explicit" ? aiChannel.profile.id : "";
  const aiCandidates = profiles.filter((profile) => canServeAI(profile));
  const followMeta = !active
    ? "还没有生图渠道"
    : canServeAI(active)
      ? `${active.name} · ${aiTextModelOf(active)}`
      : `「${active.name}」不能做 AI`;

  function chooseAI(id: string) {
    flyout.close();
    if (id === explicitAIId) return;
    void setAIProfile(id).then((ok) => {
      if (!ok) return;
      const next = describeAIChannel(useStudioStore.getState().profiles, id, useStudioStore.getState().activeProfileId);
      if (next.kind === "follow-unavailable") pushToast(aiChannelUnavailableReason(next), "warn", 6000);
      else pushToast(next.kind === "follow" ? `AI 优化和反推改为跟随生图渠道` : `AI 优化和反推改用「${next.profile.name}」`, "success");
    });
  }
  const ready = !!apiKey.trim() && !!baseURL.trim();
  const dotClass = isTestingKey ? "is-busy" : ready ? "is-ok" : "is-off";

  return (
    <>
      <button
        type="button"
        className="wb-up-pill"
        data-tip={ready ? "生图上游|切换渠道、测试连接" : "还没有可用的上游|点这里配置"}
        {...flyout.anchorProps}
      >
        <span className={cx("wb-dot", dotClass)} />
        <span className="wb-up-name">{ready ? (active?.name ?? "上游") : "未配置上游"}</span>
        {ready && imageModelID ? <span className="wb-up-model">{imageModelID}</span> : null}
        <ChevronDown className="wb-xs" />
      </button>
      <Flyout anchorRef={flyout.anchorRef} open={flyout.open} onClose={flyout.close} align="end" role="dialog" ariaLabel="上游接口" className="wb-up-fly">
        <MenuHeader>生图渠道</MenuHeader>
        {profiles.length === 0 ? (
          <div className="wb-up-empty">还没有上游配置，先新建一条再开始生成。</div>
        ) : profiles.map((profile) => {
          const checked = profile.id === activeProfileId;
          return (
            <button
              key={profile.id}
              type="button"
              className="wb-up-opt"
              role="menuitemradio"
              aria-checked={checked}
              onClick={() => {
                if (!checked) void setActiveProfile(profile.id);
                flyout.close();
              }}
            >
              <span className="wb-radio" />
              <span>
                <span className="wb-up-t">{profile.name}</span>
                <span className="wb-up-m">{[hostOf(profile.baseURL), profile.imageModelID].filter(Boolean).join(" · ") || "未填写地址"}</span>
              </span>
              {checked ? <span className={cx("wb-tag", ready ? "is-accent" : "is-warn")}>{ready ? "当前" : "缺少密钥"}</span> : <span />}
            </button>
          );
        })}
        {profiles.length > 0 ? (
          <>
            <MenuHeader>AI 渠道 · 优化和反推</MenuHeader>
            <button
              type="button"
              className="wb-up-opt"
              role="menuitemradio"
              aria-checked={!explicitAIId}
              onClick={() => chooseAI("")}
            >
              <span className="wb-radio" />
              <span>
                <span className="wb-up-t">跟随生图渠道</span>
                <span className="wb-up-m">{followMeta}</span>
              </span>
              {!explicitAIId && aiChannel.kind === "follow-unavailable" ? <span className="wb-tag is-warn">不可用</span> : <span />}
            </button>
            {aiCandidates.map((profile) => (
              <button
                key={profile.id}
                type="button"
                className="wb-up-opt"
                role="menuitemradio"
                aria-checked={profile.id === explicitAIId}
                onClick={() => chooseAI(profile.id)}
              >
                <span className="wb-radio" />
                <span>
                  <span className="wb-up-t">{profile.name}</span>
                  <span className="wb-up-m">{profile.baseURL.trim() ? aiTextModelOf(profile) : "未填写地址"}</span>
                </span>
                <span />
              </button>
            ))}
            {aiChannel.kind === "follow-unavailable" ? (
              <div className="wb-up-empty is-warn">
                <WandSparkles className="wb-xs" aria-hidden="true" />
                {aiChannelUnavailableReason(aiChannel)}
              </div>
            ) : null}
          </>
        ) : null}
        <div className="wb-up-foot">
          <button
            type="button"
            className="wb-btn is-sm"
            disabled={!ready || isTestingKey}
            onClick={() => void testAPIKey()}
          >
            {isTestingKey ? <LoaderCircle className="wb-sm wb-spin" /> : <RefreshCw className="wb-sm" />}
            {isTestingKey ? "正在测试" : "测试连接"}
          </button>
          <div className="wb-up-foot-end">
            <button
              type="button"
              className="wb-btn is-sm"
              onClick={() => {
                flyout.close();
                openUpstreamStats();
              }}
            >
              <Activity className="wb-sm" />
              统计
            </button>
            <button
              type="button"
              className="wb-btn is-sm"
              onClick={() => {
                flyout.close();
                openUpstreamConfig("app");
              }}
            >
              管理上游…
            </button>
          </div>
        </div>
      </Flyout>
    </>
  );
}

function WbThemeButton() {
  const theme = useStudioStore((state) => state.theme);
  const setTheme = useStudioStore((state) => state.setTheme);
  const flyout = useFlyout();
  const current = THEME_OPTIONS.find((option) => option.value === theme) ?? THEME_OPTIONS[0];
  return (
    <>
      <button type="button" className="wb-icon-btn" aria-label="外观" data-tip={`外观|${current.label}`} {...flyout.anchorProps}>
        {current.icon}
      </button>
      <Flyout anchorRef={flyout.anchorRef} open={flyout.open} onClose={flyout.close} align="end" ariaLabel="外观">
        {THEME_OPTIONS.map((option) => (
          <MenuItem
            key={option.value}
            icon={option.icon}
            checked={theme === option.value}
            onSelect={() => {
              setTheme(option.value);
              flyout.close();
            }}
          >
            {option.label}
          </MenuItem>
        ))}
      </Flyout>
    </>
  );
}

function WbSettingsButton() {
  const openSettings = useStudioStore((state) => state.openSettings);
  return (
    <button type="button" className="wb-icon-btn" aria-label="设置" data-tip="设置" onClick={openSettings}>
      <Settings />
    </button>
  );
}
