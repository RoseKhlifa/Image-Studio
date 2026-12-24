import { ImageIcon, X } from "lucide-react";
import { useBlobURL } from "../../../../lib/images";
import { useStudioFields } from "../../../../state/useStudioFields";
import type { SourceImage } from "../../../../types/domain";
import { useChat } from "../contracts";
import "./composer.css";

function Thumbnail({ source }: { source: SourceImage }) {
  const url = useBlobURL(source.imageBlob ?? null, source.imageB64 ?? null);
  const src = source.previewUrl || url;
  return src ? <img src={src} alt={source.name} /> : <ImageIcon size={22} aria-label={source.name} />;
}

export function ReferenceTray({ previewIndex }: { previewIndex?: number }) {
  const { nav, chat } = useChat();
  const { sources, removeSource, clearSources, reorderSources, viewSourceOnCanvas, isRunning } =
    useStudioFields(["sources", "removeSource", "clearSources", "reorderSources", "viewSourceOnCanvas", "isRunning"]);
  const locked = chat.busy || isRunning || chat.running.has(chat.current);
  if (previewIndex !== undefined) {
    const source = sources[previewIndex];
    return <>
      <div className="isc-scrim" onClick={nav.close} />
      <section className="isc-sheet isc-ref-preview" role="dialog" aria-label="参考图预览" aria-modal="true">
        <button type="button" aria-label="关闭" onClick={nav.close}><X size={20} /></button>
        {source ? <>
          <Thumbnail source={source} />
          {previewIndex > 0 && <button type="button" disabled={locked}
            onClick={() => { reorderSources(previewIndex, 0); nav.close(); }}>设为主图</button>}
          <button type="button" disabled={locked} onClick={() => {
            void viewSourceOnCanvas(previewIndex);
            nav.close();
            nav.push({ kind: "canvas" });
          }}>在画布中查看</button>
          <button type="button" disabled={locked}
            onClick={() => { removeSource(previewIndex); nav.close(); }}>移除参考图</button>
        </> : "这张图已移除"}
      </section>
    </>;
  }
  if (!sources.length) return null;
  return <div className="isc-tray">
    {sources.map((source, index) => <div className="isc-ref" key={source.path}>
      <button type="button" aria-label={`预览参考图 ${index + 1}`}
        onClick={() => nav.show({ kind: "reference", index })}>
        <Thumbnail source={source} />
        {!index && sources.length > 1 && <span>主图</span>}
      </button>
      <button type="button" className="isc-ref-remove" aria-label={`移除参考图 ${index + 1}`}
        disabled={locked} onClick={() => removeSource(index)}><span className="isc-ref-x"><X size={12} strokeWidth={2.4} /></span></button>
    </div>)}
    {sources.length === 1 ? <div className="isc-ref-note"><b>在这张图上改</b>告诉我要改哪里就行</div>
      : <button type="button" disabled={locked} onClick={clearSources}>清空</button>}
  </div>;
}
