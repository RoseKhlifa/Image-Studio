import { batchProcessEnabledFor } from "../../../state/submitInput";
import { enterBatch, setBatchActive } from "./workbenchBatch";
import { Flyout, MenuItem, useFlyout } from "./wbPrimitives";
import { BookmarkPlus, ChevronDown, FolderOpen, LayoutGrid, Plus, SquareDashedMousePointer, X } from "lucide-react";
import type { SourceImage } from "../../../types/domain";
import { useBlobURL } from "../../../lib/images";
import { annotationGuideNotice, countDrawableAnnotations } from "../../../lib/annotationGuide";
import { REFERENCE_BOARD_MIN_IMAGES, referenceBoardConfirmMessage } from "../../../lib/referenceBoard";
import type { SourceRoleId } from "../../../lib/sourceRoles";
import { useStudioFields } from "../../../state/useStudioFields";
import { pasteShortcutLabel } from "../../index";
import { wbConfirm } from "./WbConfirm";
import { WbSourceRolePicker } from "./WbSourceRolePicker";
import { useWorkbenchLayout } from "./workbenchLayout";
import "./wb-workflow.css";
import "./wb-edit-inputs.css";

// Source thumbnails for 图生图: the first image is the source, the rest ride
// along as references. Hidden in 文生图.
export function WbComposerSources() {
  const {
    mode, editSourceMode, sources, batchProcess, annotations, referenceBoardBusy,
    removeSource, selectSourceImage, viewSourceOnCanvas, compareSourceOnCanvas, openReferenceSave,
    setSourceRole, buildReferenceBoard,
  } = useStudioFields([
    "mode", "editSourceMode", "sources", "batchProcess", "annotations", "referenceBoardBusy",
    "removeSource", "selectSourceImage", "viewSourceOnCanvas", "compareSourceOnCanvas", "openReferenceSave",
    "setSourceRole", "buildReferenceBoard",
  ]);
  const layout = useWorkbenchLayout();

  if (mode !== "edit") return null;

  // Batch runs take their sources from the queue, so the tiles would be noise.
  if (batchProcessEnabledFor({ mode, editSourceMode, batchProcess })) {
    const { inputDir, discoveredSources } = batchProcess;
    const folder = inputDir.split(/[\/]/).filter(Boolean).pop();
    const previews = discoveredSources.slice(0, 6).filter((source) => source.previewUrl);
    return (
      <div className="wb-refs">
        {previews.length > 0 && (
          <div className="wb-batch-previews">
            {previews.map((source) => <img key={source.path} alt="" src={source.previewUrl} data-tip={source.name} />)}
          </div>
        )}
        <span className="wb-ref-hint wb-ref-1line" data-tip={inputDir || undefined}>
          已选 {discoveredSources.length} 张图片{folder && ` · ${folder}`}
        </span>
        <button type="button" className="wb-link" onClick={() => layout.revealInspector("batch")}>批处理设置</button>
        <button type="button" className="wb-link" onClick={() => setBatchActive(false)}>退出批处理</button>
      </div>
    );
  }

  // 画布上的标注会连同原图一起发出去，先说一声要发几处。
  const annotationCount = countDrawableAnnotations(annotations);

  async function makeBoard() {
    const ok = await wbConfirm({
      title: "拼成参考板",
      message: referenceBoardConfirmMessage(sources.length),
      confirmLabel: "拼成参考板",
    });
    if (ok) await buildReferenceBoard();
  }

  return (
    <>
      <div className="wb-refs">
        {sources.map((source, index) => (
          <WbSourceTile
            key={source.path}
            source={source}
            index={index}
            onRemove={() => removeSource(index)}
            onView={() => void viewSourceOnCanvas(index)}
            onCompare={() => void compareSourceOnCanvas(index)}
            onSave={() => openReferenceSave({
              path: source.path,
              imageB64: source.imageB64,
              fileName: source.name,
            })}
            onPickRole={(role) => setSourceRole(index, role)}
          />
        ))}
        <button type="button" className="wb-ref-add" aria-label="添加图片" data-tip="添加图片" onClick={() => void selectSourceImage()}>
          <Plus />
        </button>
        <BatchMenu count={batchProcess.discoveredSources.length} />
        {sources.length >= REFERENCE_BOARD_MIN_IMAGES ? (
          <button
            type="button"
            className="wb-btn is-sm"
            disabled={referenceBoardBusy}
            data-tip="拼成参考板|几张图拼成一张，标上 A、B、C"
            onClick={() => void makeBoard()}
          >
            <LayoutGrid className="wb-sm" />
            {referenceBoardBusy ? "拼接中…" : "拼成参考板"}
          </button>
        ) : null}
        {sources.length === 0 ? (
          <span className="wb-ref-hint">点 + 选图，或把图片拖进窗口、按 {pasteShortcutLabel} 粘贴</span>
        ) : null}
      </div>
      {annotationCount > 0 ? (
        <div className="wb-ref-note" role="status">
          <SquareDashedMousePointer />
          {annotationGuideNotice(annotationCount)}
        </div>
      ) : null}
    </>
  );
}

function BatchMenu({ count }: { count: number }) {
  const flyout = useFlyout();
  const { revealInspector } = useWorkbenchLayout();
  function pick(choice: Parameters<typeof enterBatch>[0]) {
    flyout.close();
    void enterBatch(choice, revealInspector);
  }
  return (
    <>
      <button type="button" ref={flyout.anchorRef} className="wb-btn is-sm"
        aria-haspopup aria-expanded={flyout.open} onClick={flyout.toggle}
        data-tip="一批图各改一次|选一个文件夹或多张图，每张用同一套提示词和参数各出一张">
        <FolderOpen className="wb-sm" />批量处理<ChevronDown className="wb-sm" />
      </button>
      <Flyout anchorRef={flyout.anchorRef} open={flyout.open} onClose={flyout.close} align="start" ariaLabel="批量处理">
        <MenuItem onSelect={() => pick("folder")}>选择文件夹</MenuItem>
        <MenuItem onSelect={() => pick("files")}>选择多张图片</MenuItem>
        {count > 0 && <MenuItem onSelect={() => pick("resume")}>继续上次的 {count} 张</MenuItem>}
      </Flyout>
    </>
  );
}

function WbSourceTile({
  source,
  index,
  onRemove,
  onView,
  onCompare,
  onSave,
  onPickRole,
}: {
  source: SourceImage;
  index: number;
  onRemove: () => void;
  onView: () => void;
  onCompare: () => void;
  onSave: () => void;
  onPickRole: (role: SourceRoleId | null) => void;
}) {
  const objectURL = useBlobURL(source.imageBlob ?? null, source.imageB64 ?? null);
  const previewURL = source.previewUrl || objectURL;
  const label = index === 0 ? "源图" : `参考 ${index}`;
  const fallback = source.name.split(".").pop()?.toUpperCase() ?? "IMG";

  function open(shift: boolean) {
    if (shift) onCompare();
    else onView();
  }

  return (
    <div
      className="wb-ref"
      role="button"
      tabIndex={0}
      aria-label={`${label}：${source.name}`}
      data-tip={`${label}|点击在画布查看，Shift 点击对比`}
      onClick={(event) => {
        // 分工菜单是浮层，React 会把里面的点击冒泡到这里；只认缩略图自己身上的点击。
        if (!event.currentTarget.contains(event.target as Node)) return;
        open(event.shiftKey);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        if (!event.currentTarget.contains(event.target as Node)) return;
        event.preventDefault();
        open(event.shiftKey);
      }}
    >
      {previewURL
        ? <img src={previewURL} alt="" loading="lazy" decoding="async" />
        : <span className="wb-ref-fb">{fallback}</span>}
      {/* 第 1 张是要改的原图，不设分工；参考图的角标本身就是分工按钮。 */}
      {index > 0 ? (
        <WbSourceRolePicker index={index} label={label} role={source.role} onPick={onPickRole} />
      ) : (
        <span className="wb-tag wb-ref-badge">{label}</span>
      )}
      <button
        type="button"
        className="wb-ref-star"
        aria-label={`把${label}加入常用参考图`}
        data-tip="加入常用参考图"
        onClick={(event) => {
          event.stopPropagation();
          onSave();
        }}
      >
        <BookmarkPlus />
      </button>
      <button
        type="button"
        className="wb-ref-x"
        aria-label={`移除${label}`}
        data-tip="移除"
        onClick={(event) => {
          event.stopPropagation();
          onRemove();
        }}
      >
        <X className="wb-xs" />
      </button>
    </div>
  );
}
