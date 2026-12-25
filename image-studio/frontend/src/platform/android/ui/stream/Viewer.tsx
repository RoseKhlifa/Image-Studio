import { useMemo, useEffect, useState, useRef, type TouchEvent } from "react";
import { ArrowLeftRight, Brush, Download, Info, Pencil, SlidersHorizontal } from "lucide-react";
import { useStudioStore } from "../../../../state/studioStore";
import { ensureFullHistoryItem } from "../../../../state/studioStore.runtime";
import { historyReferencePaths } from "../../../../lib/historyReferences";
import { historyFullSrc, historyPreviewSrc, useBlobURL, dataURLFromBase64 } from "../../../../lib/images";
import { saveGallery } from "../../../../lib/saveResultImage";
import { ReadImageAsBase64 } from "../../../runtime/host";
import type { HistoryItem } from "../../../../types/domain";
import { useChat, type ResultActions } from "../contracts";
import { canvasTarget } from "./canvasTarget";
import "./stream.css";

const state = useStudioStore.getState;
const fullImage = (item: HistoryItem) => ensureFullHistoryItem(item, { setState: useStudioStore.setState });

export function servedBy(item: HistoryItem) {
  return [item.upstreamName, item.upstreamModel].filter(Boolean).join(" · ");
}

export function useResultActions(): ResultActions {
  const { nav, chat } = useChat();
  return {
    open: item => nav.push({ kind: "viewer", item }),
    async edit(item, mask) {
      if (!await chat.attach(item)) return;
      if (mask) {
        const s = state();
        if (s.currentImage?.id !== item.id || !canvasTarget(s)) {
          s.pushToast("原图变了，请重新选择", "warn");
          return;
        }
        s.setField("tool", "mask");
        nav.push({ kind: "canvas" });
      } else nav.home();
    },
    async save(item) {
      try {
        const count = await saveGallery(Array.isArray(item) ? item : [item]);
        state().pushToast(count === 1 ? "已保存到相册" : `已保存到相册，共 ${count} 张`, "success");
      } catch (error) {
        state().pushToast(error instanceof Error ? error.message : "图片保存失败", "warn");
      }
    },
  };
}

function applyParams(item: HistoryItem) {
  state().applyHistoryParams(item);
  state().setField("mode", state().sources.length ? "edit" : "generate");
}

export function Viewer({ item }: { item: HistoryItem }) {
  return <ImageView key={item.id} item={item} />;
}

function ImageView({ item }: { item: HistoryItem }) {
  const { nav, chat } = useChat();
  const actions = useResultActions();
  const [full, setFull] = useState<HistoryItem>();
  const [compare, setCompare] = useState(false);
  const [source, setSource] = useState("");
  const path = historyReferencePaths(item)[0];
  const parent = (item as HistoryItem & { parentItemId?: string }).parentItemId;
  const reference = parent && chat.turns.flatMap(t => t.results).find(i => i.id === parent);
  const previewURL = useBlobURL(item.previewBlob ?? item.imageBlob);
  const fullURL = useBlobURL(full?.imageBlob);
  const preview = useMemo(() => historyPreviewSrc(item, previewURL), [item, previewURL]);
  const original = useMemo(() => historyFullSrc(full, fullURL), [full, fullURL]);
  const [loaded, setLoaded] = useState("");
  useEffect(() => {
    let live = true;
    void fullImage(item).then(result => {
      if (live && result?.id === item.id) setFull(result);
    }).catch(() => { if (live) state().pushToast("原图加载失败", "warn"); });
    return () => { live = false; };
  }, [item.id]);

  useEffect(() => {
    if (!compare || source) return;
    let live = true;
    async function load() {
      const ref = reference && await fullImage(reference);
      const embedded = ref && historyFullSrc(ref, null);
      const raw = !embedded && path ? await ReadImageAsBase64(path) : "";
      const url = embedded || (raw && dataURLFromBase64(raw));
      if (!url) throw new Error();
      if (live) setSource(url);
    }
    void load().catch(() => {
      if (live) {
        setCompare(false);
        state().pushToast("原图已不可用", "warn");
      }
    });
    return () => { live = false; };
  }, [compare, source, path, parent]);

  const [view, transform] = useState({ scale: 1, x: 0, y: 0 });
  const gesture = useRef({ distance: 0, x: 0, y: 0 });
  function touch(event: TouchEvent, move = false) {
    const [a, b = a] = Array.from(event.touches);
    if (!a) return;
    const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const x = (a.clientX + b.clientX) / 2, y = (a.clientY + b.clientY) / 2;
    const last = gesture.current;
    gesture.current = { distance, x, y };
    if (!move) return;
    const { clientWidth, clientHeight } = event.currentTarget;
    transform(v => {
      const scale = Math.min(6, Math.max(1, v.scale * (last.distance ? distance / last.distance : 1)));
      const clamp = (n: number, limit: number) => Math.max(-limit, Math.min(limit, n));
      return { scale, x: clamp(v.x + x - last.x, clientWidth * (scale - 1) / 2),
        y: clamp(v.y + y - last.y, clientHeight * (scale - 1) / 2) };
    });
  }
  const locked = chat.busy || chat.running.has(chat.current);
  return <section className="isc-view">
    <div className="isc-zoom" onTouchStart={e => touch(e)} onTouchEnd={e => touch(e)}
      onTouchMove={e => touch(e, true)} onDoubleClick={() => transform({ scale: 1, x: 0, y: 0 })}>
      {original && <img hidden src={original} alt="" onLoad={() => setLoaded(original)} />}
      <img alt={compare ? "原图" : item.prompt} src={(compare ? source : loaded || preview) || undefined}
        style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.scale})` }} />
    </div>
    <small>{compare ? source ? "原图" : "正在加载原图…" : servedBy(item)}</small>
    <div className="isc-tools">
      <button data-primary disabled={locked} onClick={() => actions.edit(item, false)}><Pencil size={16}/>接着改</button>
      <button disabled={locked} onClick={() => actions.edit(item, true)}><Brush size={16}/>局部重绘</button>
      {(path || parent) && <button aria-pressed={compare} onClick={() => setCompare(!compare)}><ArrowLeftRight size={16}/>{compare ? "看结果" : "对比"}</button>}
      <button aria-label="保存" onClick={() => actions.save(item)}><Download size={20}/></button>
      <button aria-label="详情" onClick={() => state().openResultDetail(item)}><Info size={20}/></button>
      <button disabled={locked} onClick={() => {
        applyParams(item);
        nav.home();
      }}><SlidersHorizontal size={16}/>应用参数</button>
    </div>
  </section>;
}

// The shell owns the layer. Close it before pushing a screen or opening a gate.
export function Actions({ item }: { item: HistoryItem }) {
  const { chat, nav } = useChat();
  const actions = useResultActions();
  const locked = chat.busy || chat.running.has(chat.current);
  return <>
    <div className="isc-scrim" onClick={nav.close} aria-hidden="true"/>
    <section role="dialog" aria-modal="true" aria-label="图片操作" className="isc-image-actions">
      {servedBy(item) && <strong>{servedBy(item)}</strong>}
      <button className="isc-btn" disabled={locked} onClick={() => {
        nav.close();
        void actions.edit(item, true);
      }}>局部重绘与标注</button>
      <button className="isc-btn" disabled={locked} onClick={() => {
        nav.close();
        applyParams(item);
        nav.home();
      }}>应用参数</button>
      <button className="isc-btn" onClick={() => {
        nav.close();
        void state().openResultDetail(item);
      }}>查看详情</button>
      <button className="isc-btn" onClick={nav.close}>取消</button>
    </section>
  </>;
}
