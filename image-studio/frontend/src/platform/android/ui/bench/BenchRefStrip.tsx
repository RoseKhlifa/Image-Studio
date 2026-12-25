import { useLayoutEffect } from "react";
import { History, ImageIcon, Plus, X } from "lucide-react";
import { useBlobURL } from "../../../../lib/images";
import { useStudioFields } from "../../../../state/useStudioFields";
import type { SourceImage } from "../../../../types/domain";
import { useChat } from "../contracts";
import { usePress } from "../library/filters";

export function BenchSourceThumb({ source }: { source: SourceImage }) {
  const url = useBlobURL(source.imageBlob ?? null, source.imageB64 ?? null);
  const src = source.previewUrl || url;
  return src ? <img src={src} alt={source.name} /> : <ImageIcon size={18} aria-label={source.name} />;
}

type StripProps = {
  historyCount: number;
  picking: boolean;
  onAdd: () => void;
  onOpenHistory: () => void;
  onInspectRef: (index: number) => void;
  showHistoryButton?: boolean;
  showLabel?: boolean;
};

function RefItem({
  source,
  index,
  selected,
  locked,
  onTap,
  onHold,
}: {
  source: SourceImage;
  index: number;
  selected: boolean;
  locked: boolean;
  onTap: () => void;
  onHold: () => void;
}) {
  const press = usePress(onTap, onHold);
  return (
    <button
      type="button"
      className="isc-bench-rf"
      data-selected={selected}
      aria-label={`参考图 ${index + 1}${selected ? "（主图）" : ""}`}
      aria-pressed={selected}
      disabled={locked}
      {...press}
    >
      <BenchSourceThumb source={source} />
      <span className="isc-bench-rf-n">{index + 1}</span>
    </button>
  );
}

export function BenchRefStrip({
  historyCount,
  picking,
  onAdd,
  onOpenHistory,
  onInspectRef,
  showHistoryButton = true,
  showLabel = true,
}: StripProps) {
  const { chat } = useChat();
  const { sources, reorderSources, viewSourceOnCanvas, currentImage, isRunning } = useStudioFields([
    "sources",
    "reorderSources",
    "viewSourceOnCanvas",
    "currentImage",
    "isRunning",
  ]);
  const locked = chat.busy || isRunning || chat.running.has(chat.current) || picking;

  function handleTap(index: number) {
    if (index === 0) {
      onInspectRef(0);
      return;
    }
    reorderSources(index, 0);
    if (!currentImage || currentImage.id.startsWith("source-preview:")) {
      void viewSourceOnCanvas(0);
    }
  }

  return (
    <div className="isc-bench-refs">
      {showLabel && <span className="isc-bench-refs-lbl">参考图</span>}
      <div className="isc-bench-refs-list">
        {sources.map((source, index) => (
          <RefItem
            key={`${source.path}-${index}`}
            source={source}
            index={index}
            selected={index === 0}
            locked={locked}
            onTap={() => handleTap(index)}
            onHold={() => onInspectRef(index)}
          />
        ))}
        <button
          type="button"
          className="isc-bench-rf isc-bench-rf-add"
          aria-label="添加参考图"
          disabled={locked}
          onClick={onAdd}
        >
          <Plus size={16} />
        </button>
      </div>
      {showHistoryButton && (
        <button
          type="button"
          className="isc-bench-hist"
          aria-label={`画布历史，共 ${historyCount} 张`}
          onClick={onOpenHistory}
        >
          <History size={16} />
          <b>{historyCount}</b>
        </button>
      )}
    </div>
  );
}

export function BenchRefSheet({ index, onClose }: { index: number; onClose: () => void }) {
  const { nav, chat } = useChat();
  const {
    sources,
    currentImage,
    reorderSources,
    removeSource,
    clearSources,
    viewSourceOnCanvas,
    compareSourceOnCanvas,
    isRunning,
  } = useStudioFields([
    "sources",
    "currentImage",
    "reorderSources",
    "removeSource",
    "clearSources",
    "viewSourceOnCanvas",
    "compareSourceOnCanvas",
    "isRunning",
  ]);
  const source = sources[index];
  const locked = chat.busy || isRunning || chat.running.has(chat.current);

  useLayoutEffect(() => nav.register("bench-ref", onClose), [nav, onClose]);

  const url = useBlobURL(source?.imageBlob ?? null, source?.imageB64 ?? null);
  const src = source?.previewUrl || url;

  return (
    <>
      <div className="isc-bench-scrim" aria-hidden="true" onClick={onClose} />
      <section role="dialog" aria-modal="true" aria-label="参考图操作" className="isc-bench-sheet">
        <button type="button" className="isc-sheet-dismiss" aria-label="关闭参考图操作" onClick={onClose}>
          <span className="isc-handle" />
        </button>
        <header className="isc-sheet-head">
          <h2>参考图 {index + 1}</h2>
          <button type="button" className="isc-icon" aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        {source ? (
          <>
            {src && <img className="isc-bench-ref-sheet-img" src={src} alt={source.name} />}
            <div className="isc-bench-sheet-list">
              {index > 0 && (
                <button
                  type="button"
                  className="isc-btn"
                  data-tone="solid"
                  data-block="true"
                  disabled={locked}
                  onClick={() => {
                    reorderSources(index, 0);
                    onClose();
                  }}
                >
                  设为主参考图
                </button>
              )}
              <button
                type="button"
                className="isc-btn"
                data-tone="plain"
                data-block="true"
                disabled={locked}
                onClick={() => {
                  void viewSourceOnCanvas(index);
                  onClose();
                }}
              >
                放到画布上
              </button>
              {currentImage && (
                <button
                  type="button"
                  className="isc-btn"
                  data-tone="plain"
                  data-block="true"
                  disabled={locked}
                  onClick={() => {
                    void compareSourceOnCanvas(index);
                    onClose();
                  }}
                >
                  对比这张参考图
                </button>
              )}
              <button
                type="button"
                className="isc-btn"
                data-tone="plain"
                data-block="true"
                disabled={locked}
                onClick={() => {
                  removeSource(index);
                  onClose();
                }}
              >
                移除这张参考图
              </button>
              {sources.length > 1 && (
                <button
                  type="button"
                  className="isc-btn"
                  data-tone="plain"
                  data-block="true"
                  disabled={locked}
                  onClick={() => {
                    clearSources();
                    onClose();
                  }}
                >
                  清空全部参考图
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="isc-bench-hempty">这张参考图已移除</div>
        )}
      </section>
    </>
  );
}
