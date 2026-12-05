import { useEffect, useMemo, useState } from "react";
import type React from "react";
import { Check, FolderOpen, Image as ImageIcon, ImageDown, Images, LoaderCircle } from "lucide-react";
import { useNativeFileDrag } from "../../../components/common/useNativeFileDrag";
import {
  buildHistoryItemDragExport,
  shouldUseNativeFileDrag,
  writeHistoryItemFileDragData,
} from "../../../lib/dragExport";
import { historyPreviewSrc, isGIFImage, useBlobURL, useImageLoadState } from "../../../lib/images";
import { saveHistoryItemAs, saveHistoryItemsToDirectory } from "../../../lib/saveResultImage";
import { androidSaveHint, androidTarget } from "../../../platform/android/bridge";
import { usePlatform } from "../../../platform/context";
import { ChooseDirectory, getHostCapabilities } from "../../../platform/runtime/host";
import { useStudioStore } from "../../../state/studioStore";
import type { HistoryItem } from "../../../types/domain";
import { WbDialog } from "./WbDialog";
import { SettingsNote } from "./WbSettingsKit";
import { cx } from "./wbPrimitives";
import "./wb-save-dialogs.css";

// 生成完成后问一次要不要另存到别处。由 WbDialogGates 在 savePromptRequest
// 非空时挂载，单图和批量两套排版：单图给缩略图 + 保存路径，批量给勾选网格。
// 关掉（稍后 / Esc / 另存成功）都走 closeSavePrompt，它会接着弹队列里的下一个。
export function WbSavePromptDialog() {
  const request = useStudioStore((state) => state.savePromptRequest);
  const closeSavePrompt = useStudioStore((state) => state.closeSavePrompt);
  const suppressed = useStudioStore((state) => state.savePromptSuppressed);
  const setSuppressed = useStudioStore((state) => state.setSavePromptSuppressed);
  const pushToast = useStudioStore((state) => state.pushToast);
  const { isAndroid, targetPlatform } = usePlatform();
  const [saving, setSaving] = useState(false);
  // 批量默认全选。初值就得算出来：弹窗挂载时（useLayoutEffect）要把焦点放在
  // 主按钮上，而下面那个 useEffect 要等首帧之后才跑，那时按钮还是禁用的。
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(request?.kind === "batch" ? request.items.map((item) => item.id) : []),
  );

  const singleItem = request?.kind === "single" ? request.item : null;
  const batchItems = request?.kind === "batch" ? request.items : [];

  // 关掉一个还会接着弹队列里的下一个，组件不会重新挂载，所以换了 request 要重新全选。
  useEffect(() => {
    if (request?.kind === "batch") {
      setSelectedIds(new Set(request.items.map((item) => item.id)));
      return;
    }
    setSelectedIds(new Set());
  }, [request]);

  const selectedItems = useMemo(
    () => batchItems.filter((item) => selectedIds.has(item.id)),
    [batchItems, selectedIds],
  );
  const singlePreviewURL = useBlobURL(singleItem?.previewBlob ?? singleItem?.imageBlob ?? null, singleItem?.imageB64 ?? null);
  const nativeDrag = useNativeFileDrag(singleItem?.savedPath, { item: singleItem });
  // 批量另存要调系统目录选择器，Android 壳层没有。
  const canSaveToDirectory = getHostCapabilities().nativeOutputDirectoryPicker && !isAndroid;

  async function saveSingleAs(item: HistoryItem) {
    if (saving) return;
    setSaving(true);
    try {
      const saved = await saveHistoryItemAs(item);
      if (saved) pushToast(`已保存:${saved.split(/[\\/]/).pop()}`, "success");
      closeSavePrompt();
    } catch (error: unknown) {
      pushToast(`保存失败:${errorText(error)}`, "error", 6000);
    } finally {
      setSaving(false);
    }
  }

  async function saveBatchAs() {
    if (saving) return;
    if (selectedItems.length === 0) {
      pushToast("请先勾选要另存的图片", "warn");
      return;
    }
    if (!canSaveToDirectory) {
      pushToast("当前平台暂不支持批量选择目录另存，请改用单图另存为。", "warn", 5000);
      return;
    }
    setSaving(true);
    try {
      const directory = await ChooseDirectory("选择批量另存为目录");
      if (!directory) {
        setSaving(false);
        return;
      }
      const saved = await saveHistoryItemsToDirectory(selectedItems, directory);
      pushToast(`已另存 ${saved.length} 张到 ${directory.split(/[\\/]/).pop() || directory}`, "success", 6000);
      closeSavePrompt();
    } catch (error: unknown) {
      pushToast(`批量保存失败:${errorText(error)}`, "error", 6000);
    } finally {
      setSaving(false);
    }
  }

  const suppressCheck = (
    <label className="wb-check">
      <input type="checkbox" checked={suppressed} onChange={(event) => setSuppressed(event.currentTarget.checked)} />
      <span className="wb-check-box" aria-hidden="true"><Check /></span>
      以后不再提示
    </label>
  );

  if (!request) return null;

  if (request.kind === "single") {
    const item = request.item;
    const imageSrc = historyPreviewSrc(item, singlePreviewURL);
    const dragSpec = buildHistoryItemDragExport(item);
    // 拖出缩略图 = 复制原图到资源管理器。Windows 走原生拖拽（鼠标按下后由
    // 壳层接管），其他平台用 HTML5 拖拽写文件数据。
    const onPreviewDragStart = (event: React.DragEvent<HTMLDivElement>) => {
      if (!dragSpec) {
        event.preventDefault();
        return;
      }
      event.stopPropagation();
      if (shouldUseNativeFileDrag(targetPlatform, item.savedPath)) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.effectAllowed = "copy";
      writeHistoryItemFileDragData(event.dataTransfer, item, dragSpec);
    };

    return (
      <WbDialog
        open
        onClose={closeSavePrompt}
        title="是否另存这张图片？"
        subtitle="需要放到项目、相册或其他目录时，可以现在选择目标位置另存一份。"
        icon={<ImageDown />}
        width={520}
        footerStart={suppressCheck}
        footer={(
          <>
            <button
              type="button"
              className="wb-btn-primary is-plain"
              data-autofocus=""
              disabled={saving}
              onClick={() => void saveSingleAs(item)}
            >
              {saving ? <LoaderCircle className="wb-sm wb-spin" aria-hidden="true" /> : <FolderOpen className="wb-sm" aria-hidden="true" />}
              {saving ? "保存中..." : "保存到指定位置"}
            </button>
            <button type="button" className="wb-btn" onClick={closeSavePrompt}>稍后</button>
          </>
        )}
      >
        <div className="wb-sv">
          <div className="wb-sv-top">
            <div
              className={cx("wb-sv-prev", dragSpec && "is-drag")}
              draggable={!!dragSpec && !nativeDrag.native}
              onMouseDown={nativeDrag.onMouseDown}
              onDragStart={onPreviewDragStart}
              data-tip={dragSpec ? "拖到文件夹复制原图" : undefined}
            >
              {imageSrc ? (
                <img src={imageSrc} alt="生成结果预览" decoding="async" draggable={false} />
              ) : (
                <ImageIcon aria-hidden="true" />
              )}
            </div>
            <div className="wb-sv-text">
              <p>图片已生成并保存在默认输出目录。</p>
              {item.savedPath ? <p className="wb-sv-path">{item.savedPath}</p> : null}
            </div>
          </div>

          {androidTarget.isAndroid ? <p className="wb-hint wb-sv-hint">{androidSaveHint()}</p> : null}
        </div>
      </WbDialog>
    );
  }

  const layout = batchGridLayout(batchItems.length);
  const gridStyle: React.CSSProperties = { gridTemplateColumns: `repeat(${layout.columns}, minmax(0, ${layout.tile}px))` };
  // 没法另存时焦点给「稍后」：禁用的按钮接不住焦点，Tab 就会跑出弹窗。
  const batchBlocked = selectedItems.length === 0 || !canSaveToDirectory;

  return (
    <WbDialog
      open
      onClose={closeSavePrompt}
      title={`本次结果 · ${batchItems.length} 张`}
      subtitle="单次任务只弹这一次。勾选需要的图片后，再统一另存为到目标目录。"
      icon={<Images />}
      width={760}
      height={layout.height}
      bodyClassName="wb-sv-body"
      footerStart={suppressCheck}
      footer={(
        <>
          <button
            type="button"
            className="wb-btn-primary is-plain"
            data-autofocus={batchBlocked ? undefined : ""}
            disabled={saving || batchBlocked}
            onClick={() => void saveBatchAs()}
          >
            {saving ? <LoaderCircle className="wb-sm wb-spin" aria-hidden="true" /> : <FolderOpen className="wb-sm" aria-hidden="true" />}
            {saving ? "保存中..." : `另存选中项 (${selectedItems.length})`}
          </button>
          <button type="button" className="wb-btn" data-autofocus={batchBlocked ? "" : undefined} onClick={closeSavePrompt}>稍后</button>
        </>
      )}
    >
      <div className="wb-sv-bar">
        <div className="wb-sv-bar-text">
          <span className="wb-sv-bar-t">勾选要另存的结果</span>
          <span className="wb-hint">
            当前已选 <span className="wb-num">{selectedItems.length}</span> / <span className="wb-num">{batchItems.length}</span> 张
          </span>
        </div>
        <div className="wb-sv-bar-acts">
          <button
            type="button"
            className="wb-btn is-sm"
            disabled={selectedItems.length === batchItems.length}
            onClick={() => setSelectedIds(new Set(batchItems.map((item) => item.id)))}
          >
            全选
          </button>
          <button
            type="button"
            className="wb-btn is-sm"
            disabled={selectedItems.length === 0}
            onClick={() => setSelectedIds(new Set())}
          >
            清空
          </button>
        </div>
      </div>

      <div className="wb-sv-grid wb-scroll" style={gridStyle} role="group" aria-label="勾选要另存的结果">
        {batchItems.map((item, index) => (
          <WbSaveTile
            key={item.id}
            item={item}
            index={index}
            selected={selectedIds.has(item.id)}
            onToggle={(target) => {
              setSelectedIds((previous) => {
                const next = new Set(previous);
                if (next.has(target.id)) next.delete(target.id);
                else next.add(target.id);
                return next;
              });
            }}
          />
        ))}
      </div>

      {androidTarget.isAndroid ? (
        <SettingsNote tone="warn">
          {androidSaveHint()} 当前平台批量勾选后统一目录另存尚不可用，请改用单图另存为。
        </SettingsNote>
      ) : !canSaveToDirectory ? (
        <SettingsNote tone="warn">当前环境没有可用的目录选择器，暂时无法一次性批量另存。</SettingsNote>
      ) : null}
    </WbDialog>
  );
}

// 批量网格的列数、格子尺寸和弹窗高度。格子居中排：三张以内一行；4 张 2×2；
// 5、6 张 3×2；7–9 张排成九宫格，格子缩到 144px，整格不用滚；再多就四列，
// 超过三行的在网格里滚。弹窗高度按行数算，网格刚好放下。
const SV_CHROME_HEIGHT = 222; // 标题、勾选栏、底栏和内边距（实测 219，留几像素余量）
const SV_GRID_GAP = 8;
const SV_GRID_FRAME = 22; // 网格 10px 内边距 + 1px 边框，上下各一份

function batchGridLayout(count: number): { columns: number; tile: number; height: number } {
  const total = Math.max(count, 1);
  const columns = total <= 3 ? total : total === 4 ? 2 : total <= 9 ? 3 : 4;
  const tile = total <= 6 ? 168 : 144;
  const rows = Math.min(Math.ceil(total / columns), 3);
  const grid = rows * tile + (rows - 1) * SV_GRID_GAP + SV_GRID_FRAME;
  return { columns, tile, height: SV_CHROME_HEIGHT + grid };
}

// 批量网格里的一张：点一下切换勾选，左上角打勾、右下角标序号。
function WbSaveTile({
  item,
  index,
  selected,
  onToggle,
}: {
  item: HistoryItem;
  index: number;
  selected: boolean;
  onToggle: (item: HistoryItem) => void;
}) {
  // 格子很小，静态图用预览图就够了；GIF 要整张原图才能动。
  const previewURL = useBlobURL(isGIFImage(item) ? item.imageBlob : item.previewBlob ?? item.imageBlob ?? null, item.imageB64 ?? null);
  const imageSrc = historyPreviewSrc(item, previewURL, true);
  const imageLoadState = useImageLoadState(imageSrc || null);

  return (
    <button
      type="button"
      className="wb-sv-tile"
      aria-pressed={selected}
      aria-label={`第 ${index + 1} 张`}
      onClick={() => onToggle(item)}
    >
      {imageLoadState === "ready" ? (
        <img src={imageSrc} alt="" loading="lazy" decoding="async" draggable={false} />
      ) : (
        <span className="wb-sv-ph" aria-hidden="true" />
      )}
      <span className="wb-sv-mark" aria-hidden="true"><Check /></span>
      <span className="wb-sv-i wb-num" aria-hidden="true">{index + 1}</span>
    </button>
  );
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
