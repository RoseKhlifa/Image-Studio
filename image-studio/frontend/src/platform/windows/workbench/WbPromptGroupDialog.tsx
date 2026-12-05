import type React from "react";
import { Clock3, Ellipsis, ImagePlus, Layers } from "lucide-react";
import { qualityLabel, sizeLabel } from "../../../components/history/historyLabels";
import {
  historyPromptGroupContains,
  historyPromptGroupLabel,
  type HistoryPromptGroup,
} from "../../../components/history/historyPromptGroups";
import { historyPreviewSrc, useBlobURL, useImageLoadState } from "../../../lib/images";
import type { HistoryItem } from "../../../types/domain";
import { shiftClickLabel } from "../../index";
import { WbDialog } from "./WbDialog";
import { WbHistoryThumb } from "./WbHistoryThumb";
import { cx } from "./wbPrimitives";
import "./wb-history-dialogs.css";

export type WbPromptGroupDialogProps = {
  compareItemId: string | null;
  currentItemId: string | null;
  // 为空就是关着，历史栏一直挂着这个组件。
  group: HistoryPromptGroup | null;
  onClose: () => void;
  onOpenMenu: (item: HistoryItem, x: number, y: number) => void;
  onReuse: (item: HistoryItem) => void | Promise<void>;
  onSelect: (item: HistoryItem) => void | Promise<void>;
  onToggleCompare: (item: HistoryItem | null) => void;
};

// 同提示词：上面一块是这组最新的那张加提示词和操作，下面铺出整组的缩略图。
// 右键菜单由历史栏统一渲染（onOpenMenu），所以这里只负责报坐标。
export function WbPromptGroupDialog({
  compareItemId,
  currentItemId,
  group,
  onClose,
  onOpenMenu,
  onReuse,
  onSelect,
  onToggleCompare,
}: WbPromptGroupDialogProps) {
  if (!group) return null;

  const latest = group.representative;
  const count = group.items.length;
  const label = historyPromptGroupLabel(group);
  const isCurrentGroup = historyPromptGroupContains(group, currentItemId);
  const isCompareGroup = historyPromptGroupContains(group, compareItemId);

  // 按钮位置开菜单，键盘按下去也能开在同一个地方。
  function openLatestMenu(event: React.MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    onOpenMenu(latest, Math.round(rect.left), Math.round(rect.bottom + 4));
  }

  return (
    <WbDialog
      open
      onClose={onClose}
      title="同提示词"
      subtitle="同一条提示词出的图片都收在这里。"
      icon={<Layers />}
      width={760}
      footerStart={<span>单击查看 · 双击设为源图 · {shiftClickLabel}加入对比</span>}
      footer={<button type="button" className="wb-btn" onClick={onClose}>关闭</button>}
    >
      <div className="wb-pg">
        <section className={cx("wb-pg-hero", isCurrentGroup && "is-current", isCompareGroup && "is-compare")}>
          <GroupHeroShot item={latest} />
          <div className="wb-pg-copy">
            <span className="wb-pg-kicker">
              <Layers className="wb-sm" />
              最新一张
            </span>
            <p className="wb-pg-prompt">{label}</p>
            <div className="wb-pg-meta">
              <span className="wb-pg-time">
                <Clock3 className="wb-xs" />
                <span className="wb-num">{new Date(latest.createdAt).toLocaleString()}</span>
              </span>
              <span className="wb-tag">{sizeLabel(latest.size)}</span>
              <span className="wb-tag">{qualityLabel(latest.quality)}</span>
              {isCurrentGroup ? <span className="wb-tag is-accent">当前</span> : null}
              {isCompareGroup ? <span className="wb-tag is-warn">对比 B</span> : null}
            </div>
            <div className="wb-pg-acts">
              <button type="button" className="wb-btn-primary is-plain" data-autofocus="" onClick={() => void onSelect(latest)}>
                查看最新
              </button>
              <button type="button" className="wb-btn" data-tip="设为源图|拿最新这张接着改" onClick={() => void onReuse(latest)}>
                <ImagePlus className="wb-sm" />
                设为源图
              </button>
              <button type="button" className="wb-btn" onClick={openLatestMenu}>
                <Ellipsis className="wb-sm" />
                更多
              </button>
            </div>
          </div>
        </section>

        <div className="wb-pg-sec">
          <span className="wb-lbl">全部图片</span>
          <span className="wb-num">{count} 张</span>
        </div>

        <div className="wb-hd-grid">
          {group.items.map((item, index) => (
            <WbHistoryThumb
              key={item.id}
              item={item}
              index={index}
              isCurrent={item.id === currentItemId}
              isCompare={item.id === compareItemId}
              onOpenMenu={onOpenMenu}
              onReuse={onReuse}
              onSelect={onSelect}
              onToggleCompare={onToggleCompare}
            />
          ))}
        </div>
      </div>
    </WbDialog>
  );
}

// 代表图（最新那张）。单独一个组件，上面那层就不用带 hook，group 为空时能直接返回。
function GroupHeroShot({ item }: { item: HistoryItem }) {
  const previewURL = useBlobURL(item.previewBlob ?? item.imageBlob ?? null, item.imageB64 ?? null);
  const imageSrc = historyPreviewSrc(item, previewURL);
  const loadState = useImageLoadState(imageSrc || null);

  return (
    <div className="wb-pg-shot">
      {loadState === "ready" ? (
        <img src={imageSrc} alt="" loading="lazy" decoding="async" draggable={false} />
      ) : (
        <span className="wb-hd-ph" aria-hidden="true" />
      )}
    </div>
  );
}
