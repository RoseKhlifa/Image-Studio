import { useEffect, useState } from "react";
import { ImageOff, Images } from "lucide-react";
import {
  filterReferencesByCategory,
  REFERENCE_CATEGORIES,
  referenceCategoryLabel,
  sortReferenceItems,
  type ReferenceCategory,
  type ReferenceItem,
} from "../../../lib/referenceLibrary";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { Flyout, Seg, useFlyout, type SegOption } from "./wbPrimitives";
import "./wb-workflow.css";

type CategoryTab = ReferenceCategory | "all";

const TABS: SegOption<CategoryTab>[] = [
  { value: "all", label: "全部" },
  ...REFERENCE_CATEGORIES.map((category) => ({ value: category.id, label: category.label })),
];

// 工具行里的「素材」按钮：常用的商品图、角色图存在这里，点一下加进参考图。
export function WbReferencesButton() {
  const flyout = useFlyout();
  const count = useStudioStore((state) => state.references.length);

  return (
    <>
      <button
        type="button"
        className="wb-btn-ghost"
        data-tip="常用参考图|存下来的商品图、角色图，点一下加进图生图"
        {...flyout.anchorProps}
      >
        <Images className="wb-sm" />
        <span className="wb-t">素材{count > 0 ? ` ${count}` : ""}</span>
      </button>
      <Flyout
        anchorRef={flyout.anchorRef}
        open={flyout.open}
        onClose={flyout.close}
        side="top"
        align="start"
        role="dialog"
        ariaLabel="常用参考图"
        className="wb-ref-fly"
      >
        <WbReferencePicker onClose={flyout.close} />
      </Flyout>
    </>
  );
}

// 只在浮层打开时挂载：关着的时候既不订阅素材库，也不去取缩略图。
function WbReferencePicker({ onClose }: { onClose: () => void }) {
  const { references, useReference, ensureReferencePreviews, openReferenceManager } = useStudioFields([
    "references", "useReference", "ensureReferencePreviews", "openReferenceManager",
  ]);
  const [tab, setTab] = useState<CategoryTab>("all");

  useEffect(() => {
    void ensureReferencePreviews();
  }, [ensureReferencePreviews, references.length]);

  const items = sortReferenceItems(filterReferencesByCategory(references, tab));

  return (
    <>
      <div className="wb-ref-head">
        <Seg size="sm" fill ariaLabel="素材分类" value={tab} options={TABS} onChange={setTab} />
      </div>
      <div className="wb-ref-grid wb-scroll">
        {items.length === 0 ? (
          <div className="wb-ref-empty">
            <Images />
            <b>{references.length === 0 ? "还没有收藏的素材" : "这个分类下还没有素材"}</b>
            <span>出图后在画布上点「更多 → 加入常用参考图」，或在历史、源图缩略图上点收藏按钮，就能存进这里</span>
          </div>
        ) : items.map((item) => (
          <WbReferenceCard
            key={item.id}
            item={item}
            onPick={() => {
              onClose();
              void useReference(item);
            }}
            onManage={() => {
              onClose();
              openReferenceManager();
            }}
          />
        ))}
      </div>
      <div className="wb-ref-foot">
        <span className="wb-hint">点一下加进参考图</span>
        <button
          type="button"
          className="wb-link"
          onClick={() => {
            onClose();
            openReferenceManager();
          }}
        >
          管理
        </button>
      </div>
    </>
  );
}

function WbReferenceCard({
  item,
  onPick,
  onManage,
}: {
  item: ReferenceItem;
  onPick: () => void;
  onManage: () => void;
}) {
  const markReferenceMissing = useStudioStore((state) => state.markReferenceMissing);
  const preview = useStudioStore((state) => state.referencePreviews[item.id]);

  // 文件被删或移走了：显示占位，点一下去管理里删掉这条。
  if (preview?.missing) {
    return (
      <button
        type="button"
        className="wb-ref-card"
        data-tip={`${item.name}|文件不在了，去管理里删掉这条`}
        onClick={onManage}
      >
        <span className="wb-ref-thumb is-missing">
          <ImageOff className="wb-sm" />
        </span>
        <span className="wb-ref-name">{item.name}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      className="wb-ref-card"
      data-tip={`${item.name}|${referenceCategoryLabel(item.category)} · 点一下加进参考图`}
      onClick={onPick}
    >
      <span className="wb-ref-thumb">
        {preview?.url ? (
          <img src={preview.url} alt="" loading="lazy" decoding="async" onError={() => markReferenceMissing(item.id)} />
        ) : null}
        <span className="wb-ref-cat">{referenceCategoryLabel(item.category)}</span>
      </span>
      <span className="wb-ref-name">{item.name}</span>
    </button>
  );
}
