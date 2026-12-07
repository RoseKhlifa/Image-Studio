import { useEffect, useState } from "react";
import { ChevronRight, GitBranch, ImageOff } from "lucide-react";
import { buildEditChain, findLoadedBySavedPath, type EditChain } from "../../../lib/editChain";
import { loadHistoryBySavedPath } from "../../../lib/storage";
import { RegisterImportedImageAsset, RegisterMediaAsset } from "../../../platform/runtime/host";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import type { HistoryItem } from "../../../types/domain";
import { historyPreviewSrc } from "../../../lib/images";
import { cx } from "./wbPrimitives";
import "./wb-history-star.css";

// 生成详情里的「修改链」：顺着这条记录的源图往上找，把从最早一轮到当前这条排成
// 一行缩略图，点一张就打开那条记录的详情。不是图生图的记录不显示这一段。
//
// 先在已加载的历史里找，找不到再问存储（数据库能按出图文件查）；都查不到就断在
// 那里，末尾说明更早的记录没有加载。
export function WbEditChain({ item }: { item: HistoryItem }) {
  const { openResultDetail } = useStudioFields(["openResultDetail"]);
  const [chain, setChain] = useState<EditChain | null>(null);

  useEffect(() => {
    if (item.mode !== "edit") {
      setChain(null);
      return;
    }
    let alive = true;
    setChain(null);
    void (async () => {
      const result = await buildEditChain(item, async (savedPath) => {
        // 已经加载出来的历史里先找一遍，省一次存储查询。
        const loaded = findLoadedBySavedPath(useStudioStore.getState().history, savedPath);
        if (loaded) return loaded;
        return loadHistoryBySavedPath(savedPath);
      });
      if (alive) setChain(result);
    })();
    return () => {
      alive = false;
    };
  }, [item]);

  if (item.mode !== "edit") return null;
  // 只有当前这一条，而且没断：说明源图不是本应用出的图，没有链可看。
  if (!chain || (chain.items.length <= 1 && !chain.truncated)) return null;

  return (
    <section className="wb-rd-sec">
      <h3 className="wb-rd-h">
        <GitBranch className="wb-xs" />
        修改链
        <span className="wb-rd-count wb-num">{chain.items.length}</span>
      </h3>
      <p className="wb-hint">这张图是一轮轮改出来的，点一张看那一轮的详情。</p>
      <div className="wb-rd-chain wb-scroll">
        {chain.truncated ? (
          <>
            <span className="wb-rd-chain-more">更早的记录没有加载</span>
            <span className="wb-rd-chain-arrow" aria-hidden="true"><ChevronRight /></span>
          </>
        ) : null}
        {chain.items.map((step, index) => (
          <span className="wb-rd-chain-step" key={step.id}>
            {index > 0 ? (
              <span className="wb-rd-chain-arrow" aria-hidden="true"><ChevronRight /></span>
            ) : null}
            <WbEditChainItem
              step={step}
              isCurrent={step.id === item.id}
              position={index + 1}
              total={chain.items.length}
              onOpen={() => {
                if (step.id !== item.id) void openResultDetail(step);
              }}
            />
          </span>
        ))}
      </div>
    </section>
  );
}

function WbEditChainItem({
  step,
  isCurrent,
  position,
  total,
  onOpen,
}: {
  step: HistoryItem;
  isCurrent: boolean;
  position: number;
  total: number;
  onOpen: () => void;
}) {
  const label = `第 ${position}/${total} 轮`;
  const tip = `${label}${isCurrent ? "（当前）" : ""}|${step.prompt?.slice(0, 80) || "(无 prompt)"}`;
  // 从存储里读出来的记录身上没有这次会话的预览地址（那种地址只在本次运行里有效），
  // 所以这里按它的文件再登记一次，拿到能显示的地址。
  const [src, setSrc] = useState(() => historyPreviewSrc(step, null));

  useEffect(() => {
    const direct = historyPreviewSrc(step, null);
    setSrc(direct);
    if (direct || !step.savedPath) return;
    let alive = true;
    const register = step.thumbPath
      ? RegisterMediaAsset(step.savedPath, step.thumbPath)
      : RegisterImportedImageAsset(step.savedPath);
    register.then(
      (ref) => {
        if (alive) setSrc(ref?.previewUrl || ref?.fullUrl || "");
      },
      () => {
        // 文件被移走或在应用目录外：显示一个占位，不报错。
        if (alive) setSrc("");
      },
    );
    return () => {
      alive = false;
    };
  }, [step]);

  return (
    <button
      type="button"
      className={cx("wb-rd-chain-item", isCurrent && "is-current")}
      aria-label={label}
      aria-current={isCurrent ? "true" : undefined}
      data-tip={tip}
      onClick={onOpen}
    >
      {src
        ? <img src={src} alt={label} decoding="async" draggable={false} />
        : <ImageOff className="wb-sm" aria-hidden="true" />}
    </button>
  );
}
