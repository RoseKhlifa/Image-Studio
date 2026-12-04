import { Copy, MoreHorizontal, Server, Target, Trash2, WandSparkles } from "lucide-react";
import type { UpstreamProfile } from "../../../types/domain";
import { SettingsGroup } from "./WbSettingsKit";
import { Flyout, MenuItem, MenuSeparator, cx, useFlyout } from "./wbPrimitives";

// 渠道列表（demo 的 .prof 卡片）：点卡片 = 选中并编辑这条配置，右边的「…」
// 菜单放老列表里那几个按钮（设为生图 / 设为 AI / 复制 / 删除）。
// 生图渠道和 AI 渠道用 tag 标出来，状态点显示生图渠道当前是否可用。

function hostOf(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    return new URL(trimmed).host || trimmed;
  } catch {
    return trimmed.replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
  }
}

function modelOf(profile: UpstreamProfile): string {
  return profile.apiMode === "responses" ? profile.textModelID : profile.imageModelID;
}

export function WbUpstreamProfileCards({
  profiles,
  selectedId,
  activeProfileId,
  aiProfileId,
  isTestingKey,
  draftAPIMode,
  autoFocusSelected,
  onSelect,
  onSetActive,
  onSetAI,
  onDuplicate,
  onDelete,
}: {
  profiles: UpstreamProfile[];
  selectedId: string;
  activeProfileId: string;
  aiProfileId: string;
  isTestingKey: boolean;
  // 选中那条的草稿 API 形态：草稿刚改成 Responses、还没保存时也允许设为 AI 渠道
  // （和老列表一致，设之前会先保存）。
  draftAPIMode?: UpstreamProfile["apiMode"];
  // 弹窗打开时把初始焦点放在选中的渠道卡片上。
  autoFocusSelected?: boolean;
  onSelect: (id: string) => void;
  onSetActive: (profile: UpstreamProfile) => void;
  onSetAI: (profile: UpstreamProfile) => void;
  onDuplicate: (profile: UpstreamProfile) => void;
  onDelete: (profile: UpstreamProfile) => void;
}) {
  return (
    <SettingsGroup label="上游渠道">
      {profiles.map((profile) => {
        const selected = profile.id === selectedId;
        return (
          <ProfileCard
            key={profile.id}
            profile={profile}
            selected={selected}
            autoFocus={selected && autoFocusSelected === true}
            apiMode={selected && draftAPIMode ? draftAPIMode : profile.apiMode}
            isActive={profile.id === activeProfileId}
            isAI={profile.id === aiProfileId}
            isTestingKey={isTestingKey}
            onSelect={onSelect}
            onSetActive={onSetActive}
            onSetAI={onSetAI}
            onDuplicate={onDuplicate}
            onDelete={onDelete}
          />
        );
      })}
    </SettingsGroup>
  );
}

function ProfileCard({
  profile,
  selected,
  autoFocus,
  apiMode,
  isActive,
  isAI,
  isTestingKey,
  onSelect,
  onSetActive,
  onSetAI,
  onDuplicate,
  onDelete,
}: {
  profile: UpstreamProfile;
  selected: boolean;
  autoFocus: boolean;
  apiMode: UpstreamProfile["apiMode"];
  isActive: boolean;
  isAI: boolean;
  isTestingKey: boolean;
  onSelect: (id: string) => void;
  onSetActive: (profile: UpstreamProfile) => void;
  onSetAI: (profile: UpstreamProfile) => void;
  onDuplicate: (profile: UpstreamProfile) => void;
  onDelete: (profile: UpstreamProfile) => void;
}) {
  const menu = useFlyout();
  const ready = !!profile.baseURL.trim();
  const meta = [hostOf(profile.baseURL) || "未填写地址", modelOf(profile)].filter(Boolean).join(" · ");
  const dot = isActive ? (isTestingKey ? "is-busy" : ready ? "is-ok" : "is-warn") : "is-off";

  return (
    <div className={cx("wb-prof", selected && "is-current")}>
      <button
        type="button"
        className="wb-prof-main"
        aria-current={selected ? "true" : "false"}
        data-autofocus={autoFocus ? "" : undefined}
        onClick={() => onSelect(profile.id)}
      >
        <Server aria-hidden="true" />
        <span className="wb-sc-text">
          <span className="wb-sc-t">{profile.name}</span>
          <span className="wb-sc-d wb-num">{meta}</span>
        </span>
        {isActive ? <span className="wb-tag is-accent">生图</span> : null}
        {isAI ? <span className="wb-tag is-ok">AI</span> : null}
        <span className={cx("wb-dot", dot)} />
      </button>
      <button
        type="button"
        className="wb-icon-btn is-sm wb-prof-more"
        aria-label={`${profile.name} 的更多操作`}
        data-tip="更多操作|设为渠道、复制、删除"
        {...menu.anchorProps}
      >
        <MoreHorizontal />
      </button>
      <Flyout anchorRef={menu.anchorRef} open={menu.open} onClose={menu.close} align="end" ariaLabel={`${profile.name} 的操作`}>
        <MenuItem
          icon={<Target />}
          disabled={isActive}
          onSelect={() => {
            menu.close();
            onSetActive(profile);
          }}
        >
          {isActive ? "当前生图渠道" : "设为生图渠道"}
        </MenuItem>
        <MenuItem
          icon={<WandSparkles />}
          disabled={isAI || apiMode !== "responses"}
          onSelect={() => {
            menu.close();
            onSetAI(profile);
          }}
        >
          {isAI ? "当前 AI 渠道" : "设为 AI 渠道"}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          icon={<Copy />}
          onSelect={() => {
            menu.close();
            onDuplicate(profile);
          }}
        >
          复制
        </MenuItem>
        <MenuItem
          icon={<Trash2 />}
          danger
          onSelect={() => {
            menu.close();
            onDelete(profile);
          }}
        >
          删除
        </MenuItem>
      </Flyout>
    </div>
  );
}
