import { Plus, X } from "lucide-react";
import type { SourceImage } from "../../../types/domain";
import { useBlobURL } from "../../../lib/images";
import { useStudioFields } from "../../../state/useStudioFields";
import { pasteShortcutLabel } from "../../index";
import { useWorkbenchLayout } from "./workbenchLayout";

// Source thumbnails for 图生图: the first image is the source, the rest ride
// along as references. Hidden in 文生图.
export function WbComposerSources() {
  const { mode, sources, batchProcess, removeSource, selectSourceImage, viewSourceOnCanvas, compareSourceOnCanvas } = useStudioFields([
    "mode", "sources", "batchProcess", "removeSource", "selectSourceImage", "viewSourceOnCanvas", "compareSourceOnCanvas",
  ]);
  const layout = useWorkbenchLayout();

  if (mode !== "edit") return null;

  // Batch runs take their sources from the queue, so the tiles would be noise.
  if (batchProcess.enabled) {
    return (
      <div className="wb-refs">
        <span className="wb-ref-hint wb-ref-1line">
          批处理模式，源图来自队列里的 {batchProcess.discoveredSources.length} 张图
        </span>
        <button type="button" className="wb-link" onClick={() => layout.revealInspector("batch")}>批处理设置</button>
      </div>
    );
  }

  return (
    <div className="wb-refs">
      {sources.map((source, index) => (
        <WbSourceTile
          key={source.path}
          source={source}
          index={index}
          onRemove={() => removeSource(index)}
          onView={() => void viewSourceOnCanvas(index)}
          onCompare={() => void compareSourceOnCanvas(index)}
        />
      ))}
      <button type="button" className="wb-ref-add" aria-label="添加图片" data-tip="添加图片" onClick={() => void selectSourceImage()}>
        <Plus />
      </button>
      {sources.length === 0 ? (
        <span className="wb-ref-hint">点 + 选图，或把图片拖进窗口、按 {pasteShortcutLabel} 粘贴</span>
      ) : null}
    </div>
  );
}

function WbSourceTile({
  source,
  index,
  onRemove,
  onView,
  onCompare,
}: {
  source: SourceImage;
  index: number;
  onRemove: () => void;
  onView: () => void;
  onCompare: () => void;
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
      onClick={(event) => open(event.shiftKey)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open(event.shiftKey);
      }}
    >
      {previewURL
        ? <img src={previewURL} alt="" loading="lazy" decoding="async" />
        : <span className="wb-ref-fb">{fallback}</span>}
      <span className="wb-tag wb-ref-badge">{label}</span>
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
