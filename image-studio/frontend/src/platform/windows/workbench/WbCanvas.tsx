import { batchProcessEnabledFor } from "../../../state/submitInput";
import { useEffect, useState } from "react";
import {
  BookmarkPlus, ChevronDown, Columns2, Copy, Crop, Download, Ellipsis, Expand, FileDown, FlipHorizontal2, FlipVertical2, FolderOpen,
  Hand, Image as ImageIcon, Info, LayoutGrid, Link, Maximize, Minimize, Paintbrush, PanelLeft, PanelRight,
  Redo2, RotateCcwSquare, RotateCwSquare, Scaling, Scan, Square, SquareDashed, Undo2, X,
} from "lucide-react";
import { CanvasStage } from "../../../components/canvas/CanvasStage";
import { copyImageB64ToClipboard, copyImageURLToClipboard } from "../../../components/canvas/canvasImage";
import { useImageDragOut } from "../../../components/canvas/useImageDragOut";
import { isModalDialogOpen } from "../../../components/common/modalState";
import { historyFullSrc } from "../../../lib/images";
import { exportDisabledReason, exportSourceFormat } from "../../../lib/imageExport";
import type { HistoryItem } from "../../../types/domain";
import { canRevealFile, RevealFile } from "../../../platform/runtime/host";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { copyShortcutLabel, fullscreenShortcutLabel, redoShortcutLabel, revealInFolderLabel, undoShortcutLabel } from "../../index";
import { selectedRectAnnotation } from "./WbCanvasOptions";
import { WbEmptyState } from "./WbEmptyState";
import { WbExportDialog } from "./WbExportDialog";
import { WbRunStage, WbStreamBadge } from "./WbRunStage";
import { WbToasts } from "./WbToasts";
import { Flyout, MenuItem, MenuSeparator, Seg, useFlyout } from "./wbPrimitives";
import { useWorkbenchLayout } from "./workbenchLayout";
import "./wb-canvas.css";

export { WbCanvasNotices } from "./WbCanvasNotices";
export { WbOptionsBar } from "./WbCanvasOptions";

// CanvasStage publishes the view helpers on the window; the toolbar is the only
// caller inside the workbench, so one typed accessor is enough.
type CanvasViewWindow = Window & {
  __canvasResetView?: () => void;
  __canvasZoomTo?: (scale: number) => void;
};

function canvasView(): CanvasViewWindow {
  return window as CanvasViewWindow;
}

// Same path as CanvasStage's Ctrl+C handler: materialize first, then write the
// blob, and report the result either way.
function copyCurrentImage() {
  const store = useStudioStore.getState();
  const currentImage = store.currentImage;
  if (!currentImage) return;
  store.materializeCurrentImage(currentImage).then((full) => (
    full.fullUrl
      ? copyImageURLToClipboard(full.fullUrl)
      : copyImageB64ToClipboard(full.imageB64 ?? "")
  )).then((ok) => {
    const pushToast = useStudioStore.getState().pushToast;
    if (ok) pushToast("已复制图片到剪贴板", "success");
    else pushToast("复制失败,当前运行环境拒绝写剪贴板", "error");
  });
}

function copySavedPath(path: string) {
  const pushToast = useStudioStore.getState().pushToast;
  navigator.clipboard.writeText(path).then(
    () => pushToast("已复制路径", "success"),
    () => pushToast("复制失败", "error"),
  );
}

function revealSavedFile(path: string) {
  RevealFile(path).catch((error) => {
    useStudioStore.getState().pushToast(error?.message ?? "无法打开所在文件夹", "warn");
  });
}

export function WbCanvasToolbar() {
  const layout = useWorkbenchLayout();
  const {
    currentImage, tool, provider, mode, editSourceMode, batchProcess,
    undoStack, redoStack, undo, redo,
    annotations, selectedAnnotationId,
    batchResults, resultGridOpen, openResultGrid, closeResultGrid,
    compareB, setCompareB, fullscreen, toggleFullscreen,
    setField, activateMaskTool, saveCurrentImageAs,
    rotateCurrent, flipCurrent, cropToRect, reuseAsSource, openResultDetail, saveImageToReferences,
    activateOutpaintTool, cancelOutpaint,
  } = useStudioFields([
    "currentImage", "tool", "provider", "mode", "editSourceMode", "batchProcess",
    "undoStack", "redoStack", "undo", "redo",
    "annotations", "selectedAnnotationId",
    "batchResults", "resultGridOpen", "openResultGrid", "closeResultGrid",
    "compareB", "setCompareB", "fullscreen", "toggleFullscreen",
    "setField", "activateMaskTool", "saveCurrentImageAs",
    "rotateCurrent", "flipCurrent", "cropToRect", "reuseAsSource", "openResultDetail", "saveImageToReferences",
    "activateOutpaintTool", "cancelOutpaint",
  ]);
  const xform = useFlyout();
  const more = useFlyout();
  // 「导出…」弹窗：压缩 / 转格式 / 改尺寸后另存一份。
  const [exportItem, setExportItem] = useState<HistoryItem | null>(null);

  const hasImage = !!currentImage;
  const savedPath = currentImage?.savedPath;
  // 复制按钮兼做拖出：点一下复制到剪贴板，按住拖动把原图文件拖到文件夹或别的软件。
  const dragOut = useImageDragOut(currentImage, historyFullSrc(currentImage, null));
  const maskDisabledReason = provider === "google"
    ? "Google Interactions 不支持 OpenAI 蒙版参数"
    : provider === "grok"
      ? "Grok Imagine 不支持 OpenAI 蒙版参数"
      : batchProcessEnabledFor({ mode, editSourceMode, batchProcess })
        ? "批量目录处理不支持单图蒙版"
        : undefined;
  const cropRect = selectedRectAnnotation(annotations, selectedAnnotationId);
  const showGridToggle = batchResults.length > 1;
  // GIF 动图转格式后只剩一帧，SVG 是矢量图，这两种不给「导出…」。
  const exportBlocked = exportDisabledReason(exportSourceFormat(currentImage));

  // The mask tool can become unavailable while it is selected (upstream switch,
  // batch processing turned on): fall back to panning. 扩图走同一条蒙版链路,
  // 同样退回拖动。
  useEffect(() => {
    if (!maskDisabledReason) return;
    if (tool === "mask") setField("tool", "pan");
    else if (tool === "outpaint") cancelOutpaint();
  }, [cancelOutpaint, maskDisabledReason, setField, tool]);

  function setTool(next: "pan" | "mask" | "annotate" | "outpaint") {
    if (next === "mask") void activateMaskTool();
    else if (next === "outpaint") void activateOutpaintTool();
    else {
      if (tool === "outpaint") cancelOutpaint();
      setField("tool", next);
    }
  }

  // 工具快捷键 1-4。画布里的 useCanvasShortcuts 只认前三个(旧界面和安卓没有
  // 扩图入口),第 4 个在工作台这边接。
  useEffect(() => {
    if (!hasImage) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== "4") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (isModalDialogOpen()) return;
      event.preventDefault();
      if (maskDisabledReason) {
        useStudioStore.getState().pushToast(maskDisabledReason, "warn");
        return;
      }
      void useStudioStore.getState().activateOutpaintTool();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasImage, maskDisabledReason]);

  return (
    // 本批有多张结果时右边多一个「单张 / 网格」，工具栏要更早让位（见 wb-canvas.css）。
    <div className={showGridToggle ? "wb-toolbar has-grid" : "wb-toolbar"}>
      <div className="wb-tgroup">
        {fullscreen ? null : (
          <>
            <button
              type="button"
              className="wb-icon-btn"
              aria-label="参数面板"
              aria-pressed={layout.inspectorOpen && !layout.focusMode}
              data-tip="参数面板"
              onClick={layout.toggleInspector}
            >
              <PanelLeft />
            </button>
            <span className="wb-sep" />
          </>
        )}
        <Seg
          value={tool}
          icons
          ariaLabel="工具"
          options={[
            { value: "pan", label: <Hand />, ariaLabel: "拖动和缩放", tip: "拖动 / 缩放|1", disabled: !hasImage },
            {
              value: "mask",
              label: <Paintbrush />,
              ariaLabel: "蒙版画笔",
              tip: maskDisabledReason ?? "蒙版画笔|2",
              disabled: !hasImage || !!maskDisabledReason,
            },
            { value: "annotate", label: <SquareDashed />, ariaLabel: "画框标注", tip: "画框标注|3", disabled: !hasImage },
            {
              value: "outpaint",
              label: <Scaling />,
              ariaLabel: "扩图",
              tip: maskDisabledReason ?? "扩图|4 · 把画面往外扩,新增的边交给模型补",
              disabled: !hasImage || !!maskDisabledReason,
            },
          ]}
          onChange={setTool}
        />
        <span className="wb-sep" />
        <button
          type="button"
          className="wb-icon-btn"
          aria-label="撤销"
          data-tip={`撤销|${undoShortcutLabel}`}
          disabled={undoStack.length === 0}
          onClick={undo}
        >
          <Undo2 />
        </button>
        <button
          type="button"
          className="wb-icon-btn"
          aria-label="重做"
          data-tip={`重做|${redoShortcutLabel}`}
          disabled={redoStack.length === 0}
          onClick={redo}
        >
          <Redo2 />
        </button>
        <button
          type="button"
          className="wb-icon-btn has-caret"
          aria-label="旋转和翻转"
          data-tip="旋转 / 翻转"
          disabled={!hasImage}
          {...xform.anchorProps}
        >
          <RotateCwSquare />
          <ChevronDown className="wb-xs" />
        </button>
        <Flyout anchorRef={xform.anchorRef} open={xform.open} onClose={xform.close} ariaLabel="旋转和翻转">
          <MenuItem
            icon={<RotateCcwSquare />}
            disabled={!savedPath}
            onSelect={() => {
              xform.close();
              void rotateCurrent(-90);
            }}
          >
            向左旋转 90°
          </MenuItem>
          <MenuItem
            icon={<RotateCwSquare />}
            disabled={!savedPath}
            onSelect={() => {
              xform.close();
              void rotateCurrent(90);
            }}
          >
            向右旋转 90°
          </MenuItem>
          <MenuItem
            icon={<FlipHorizontal2 />}
            disabled={!savedPath}
            onSelect={() => {
              xform.close();
              void flipCurrent(true);
            }}
          >
            水平翻转
          </MenuItem>
          <MenuItem
            icon={<FlipVertical2 />}
            disabled={!savedPath}
            onSelect={() => {
              xform.close();
              void flipCurrent(false);
            }}
          >
            竖直翻转
          </MenuItem>
          {cropRect ? (
            <>
              <MenuSeparator />
              <MenuItem
                icon={<Crop />}
                onSelect={() => {
                  xform.close();
                  void cropToRect(cropRect.x, cropRect.y, cropRect.width!, cropRect.height!);
                }}
              >
                裁出选中矩形
              </MenuItem>
            </>
          ) : null}
        </Flyout>
      </div>

      <div className="wb-tgroup">
        {showGridToggle ? (
          <>
            <Seg
              value={resultGridOpen ? "grid" : "single"}
              size="sm"
              ariaLabel="结果视图"
              options={[
                {
                  value: "single",
                  label: <><Square className="wb-sm wb-view-ic" aria-hidden="true" /><span className="wb-view-t">单张</span></>,
                  ariaLabel: "单张",
                  tip: "单张|只看当前这一张",
                },
                {
                  value: "grid",
                  label: <><LayoutGrid className="wb-sm wb-view-ic" aria-hidden="true" /><span className="wb-view-t">网格</span></>,
                  ariaLabel: "网格",
                  tip: `网格|本批 ${batchResults.length} 张`,
                },
              ]}
              onChange={(mode) => (mode === "grid" ? openResultGrid() : closeResultGrid())}
            />
            <span className="wb-sep" />
          </>
        ) : null}
        <button
          type="button"
          className="wb-icon-btn wb-tb-fit"
          aria-label="适应窗口"
          data-tip="适应窗口|F"
          disabled={!hasImage}
          onClick={() => canvasView().__canvasResetView?.()}
        >
          <Scan />
        </button>
        <WbZoomButton disabled={!hasImage} />
        {fullscreen ? null : (
          <button
            type="button"
            className="wb-icon-btn"
            aria-label="专注模式"
            aria-pressed={layout.focusMode}
            data-tip="专注模式|隐藏两侧面板和底部输入框"
            onClick={layout.toggleFocusMode}
          >
            <Expand />
          </button>
        )}
        <span className="wb-sep" />
        <button
          type="button"
          className="wb-icon-btn wb-tb-copy"
          aria-label="复制图片"
          data-tip={dragOut
            ? `复制图片|${copyShortcutLabel} · 按住拖动可直接拖到文件夹或其他软件`
            : `复制图片|${copyShortcutLabel}`}
          disabled={!hasImage}
          onClick={copyCurrentImage}
          {...dragOut?.props}
        >
          <Copy />
        </button>
        <button
          type="button"
          className="wb-btn is-sm"
          aria-label="另存为"
          data-tip="另存为|保存一份到别的位置"
          disabled={!hasImage}
          onClick={() => void saveCurrentImageAs()}
        >
          <Download className="wb-sm" />
          <span className="wb-t">另存为</span>
        </button>
        <button type="button" className="wb-icon-btn" aria-label="更多操作" data-tip="更多" disabled={!hasImage} {...more.anchorProps}>
          <Ellipsis />
        </button>
        <Flyout anchorRef={more.anchorRef} open={more.open} onClose={more.close} align="end" ariaLabel="更多操作">
          <MenuItem
            icon={<FileDown />}
            disabled={!!exportBlocked}
            meta={exportBlocked ?? undefined}
            onSelect={() => {
              more.close();
              if (currentImage && !exportBlocked) setExportItem(currentImage);
            }}
          >
            导出…
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<ImageIcon />}
            onSelect={() => {
              more.close();
              if (currentImage) void reuseAsSource(currentImage);
            }}
          >
            以这张图继续编辑
          </MenuItem>
          <MenuItem
            icon={<BookmarkPlus />}
            onSelect={() => {
              more.close();
              if (currentImage) saveImageToReferences(currentImage);
            }}
          >
            加入常用参考图
          </MenuItem>
          <MenuItem
            icon={<Info />}
            onSelect={() => {
              more.close();
              if (currentImage) void openResultDetail(currentImage);
            }}
          >
            详情
          </MenuItem>
          <MenuItem
            icon={<Columns2 />}
            kbd="B"
            onSelect={() => {
              more.close();
              setCompareB(compareB ? null : currentImage);
            }}
          >
            {compareB ? "取消对比" : "用作对比图"}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<Copy />}
            kbd={copyShortcutLabel}
            onSelect={() => {
              more.close();
              copyCurrentImage();
            }}
          >
            复制图片
          </MenuItem>
          <MenuItem
            icon={<Link />}
            disabled={!savedPath}
            onSelect={() => {
              more.close();
              if (savedPath) copySavedPath(savedPath);
            }}
          >
            复制本地路径
          </MenuItem>
          {canRevealFile() ? (
            <MenuItem
              icon={<FolderOpen />}
              disabled={!savedPath}
              onSelect={() => {
                more.close();
                if (savedPath) revealSavedFile(savedPath);
              }}
            >
              {revealInFolderLabel}
            </MenuItem>
          ) : null}
          <MenuSeparator />
          <MenuItem
            icon={fullscreen ? <Minimize /> : <Maximize />}
            kbd={fullscreenShortcutLabel}
            onSelect={() => {
              more.close();
              void toggleFullscreen();
            }}
          >
            {fullscreen ? "退出全屏" : "全屏"}
          </MenuItem>
          <MenuItem
            icon={<X />}
            meta="不删历史"
            onSelect={() => {
              more.close();
              setField("currentImage", null);
            }}
          >
            清空画板
          </MenuItem>
        </Flyout>
        <span className="wb-sep" />
        {fullscreen ? (
          <button
            type="button"
            className="wb-btn is-sm"
            data-tip={`退出全屏|${fullscreenShortcutLabel}`}
            onClick={() => void toggleFullscreen()}
          >
            <Minimize className="wb-sm" />
            退出全屏
          </button>
        ) : (
          <button
            type="button"
            className="wb-icon-btn"
            aria-label="历史面板"
            aria-pressed={layout.historyOpen && !layout.focusMode}
            data-tip="历史面板"
            onClick={layout.toggleHistory}
          >
            <PanelRight />
          </button>
        )}
      </div>
      {exportItem ? <WbExportDialog item={exportItem} onClose={() => setExportItem(null)} /> : null}
    </div>
  );
}

// Separate component so wheel zooming only repaints the zoom label.
function WbZoomButton({ disabled }: { disabled: boolean }) {
  const viewZoom = useStudioStore((state) => state.viewZoom);
  const flyout = useFlyout();
  return (
    <>
      <button type="button" className="wb-zoom-btn" aria-label="缩放比例" disabled={disabled} {...flyout.anchorProps}>
        <span>{Math.round(viewZoom * 100)}%</span>
        <ChevronDown className="wb-xs" />
      </button>
      <Flyout anchorRef={flyout.anchorRef} open={flyout.open} onClose={flyout.close} align="end" ariaLabel="缩放比例">
        <MenuItem
          icon={<Scan />}
          kbd="F"
          onSelect={() => {
            flyout.close();
            canvasView().__canvasResetView?.();
          }}
        >
          适应窗口
        </MenuItem>
        <MenuSeparator />
        {[0.5, 1, 2].map((scale) => (
          <MenuItem
            key={scale}
            className="wb-num"
            onSelect={() => {
              flyout.close();
              canvasView().__canvasZoomTo?.(scale);
            }}
          >
            {`${Math.round(scale * 100)}%`}
          </MenuItem>
        ))}
      </Flyout>
    </>
  );
}

// 稳定的元素 / 组件引用,memo 过的 CanvasStage 才不会跟着重渲染。
const WB_EMPTY_STATE = <WbEmptyState />;
const WB_STREAM_BADGE = <WbStreamBadge />;

export function WbCanvasViewport() {
  return (
    <div className="wb-viewport">
      <CanvasStage emptyState={WB_EMPTY_STATE} resultGrid={WbRunStage} streamBadge={WB_STREAM_BADGE} dragHandle={false} />
      <WbToasts />
    </div>
  );
}

