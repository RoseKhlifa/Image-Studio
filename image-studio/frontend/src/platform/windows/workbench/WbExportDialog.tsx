import { useEffect, useMemo, useRef, useState } from "react";
import { Download, LoaderCircle } from "lucide-react";
import type { HistoryItem } from "../../../types/domain";
import { dataURLFromBase64 } from "../../../lib/images";
import {
  DEFAULT_EXPORT_SETTINGS,
  EXPORT_MAX_EDGE_PRESETS,
  MAX_EXPORT_EDGE,
  MAX_EXPORT_QUALITY,
  MIN_EXPORT_EDGE,
  MIN_EXPORT_QUALITY,
  canEncodeWebP,
  exportExtension,
  exportFileName,
  exportMimeType,
  exportSourceFormat,
  exportUsesQuality,
  loadExportSettings,
  persistExportSettings,
  resolveExportFormat,
  scaleToMaxEdge,
  type ExportEncodeFormat,
  type ExportFormat,
  type ExportPixelSize,
} from "../../../lib/imageExport";
import { saveImageForPlatform } from "../../android/bridge";
import { ReadImageAsBase64, SaveImageAs } from "../../runtime/host";
import { useStudioStore } from "../../../state/studioStore";
import { WbDialog } from "./WbDialog";
import { SettingsNote } from "./WbSettingsKit";
import { Seg, type SegOption } from "./wbPrimitives";
import "./wb-export.css";

const FORMAT_LABELS: Record<ExportFormat, string> = {
  origin: "原格式",
  jpeg: "JPEG",
  webp: "WebP",
  png: "PNG",
};

type MaxEdgeChoice = "0" | "2048" | "1080" | "custom";

const MAX_EDGE_OPTIONS: SegOption<MaxEdgeChoice>[] = [
  { value: "0", label: "不限" },
  { value: "2048", label: "2048" },
  { value: "1080", label: "1080" },
  { value: "custom", label: "自定义" },
];

// 取原图的字节：优先用记录里带的，其次从存盘路径读，最后退回预览地址。
// 一律做成 data: / blob: 再喂给 canvas，避免跨源把画布弄脏导不出来。
async function loadSourceURL(item: HistoryItem): Promise<{ url: string; revoke: boolean }> {
  const full = await useStudioStore.getState().materializeCurrentImage(item);
  const b64 = full.imageB64?.trim() ?? "";
  if (b64) return { url: dataURLFromBase64(b64), revoke: false };
  if (full.savedPath) {
    const read = await ReadImageAsBase64(full.savedPath).catch(() => "");
    if (read) return { url: dataURLFromBase64(read), revoke: false };
  }
  const blob = full.previewBlob ?? full.imageBlob ?? null;
  if (blob) return { url: URL.createObjectURL(blob), revoke: true };
  if (full.fullUrl) {
    const fetched = await fetch(full.fullUrl).then((response) => (response.ok ? response.blob() : null)).catch(() => null);
    if (fetched) return { url: URL.createObjectURL(fetched), revoke: true };
  }
  throw new Error("读不到这张图的原始数据");
}

function decodeImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("这张图解码失败"));
    img.src = url;
  });
}

function encodeToBase64(
  img: HTMLImageElement,
  target: ExportPixelSize,
  format: ExportEncodeFormat,
  quality: number,
): string {
  const canvas = document.createElement("canvas");
  canvas.width = target.width;
  canvas.height = target.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前运行环境不支持 canvas 导出");
  // JPEG 没有透明通道，先铺白底，不然透明的地方会变黑。
  if (format === "jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const mimeType = exportMimeType(format);
  const dataURL = canvas.toDataURL(mimeType, quality / 100);
  if (!dataURL.startsWith(`data:${mimeType}`)) throw new Error(`当前运行环境编不出 ${FORMAT_LABELS[format]}`);
  const comma = dataURL.indexOf(",");
  if (comma < 0) throw new Error("编码结果不可用");
  return dataURL.slice(comma + 1);
}

// 压缩 / 转格式 / 改尺寸后再保存。原图的 GIF 动图和 SVG 不走这里，入口在
// 工具栏菜单里就是禁用的。
export function WbExportDialog({ item, onClose }: { item: HistoryItem; onClose: () => void }) {
  const pushToast = useStudioStore((state) => state.pushToast);
  const initial = useMemo(() => loadExportSettings(), []);
  const [settings, setSettings] = useState(initial);
  const [naturalSize, setNaturalSize] = useState<ExportPixelSize | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  // 上次用的是 2048 / 1080 以外的值就停在「自定义」那一档。
  const [edgeChoice, setEdgeChoice] = useState<MaxEdgeChoice>(() => (
    (EXPORT_MAX_EDGE_PRESETS as readonly number[]).includes(initial.maxEdge)
      ? (String(initial.maxEdge) as MaxEdgeChoice)
      : "custom"
  ));
  const sourceRef = useRef<{ img: HTMLImageElement; url: string; revoke: boolean } | null>(null);

  const webpOK = useMemo(() => canEncodeWebP(), []);
  const sourceFormat = useMemo(() => exportSourceFormat(item), [item]);
  const encodeFormat = resolveExportFormat(settings.format, sourceFormat);
  const usesQuality = exportUsesQuality(encodeFormat);
  // 自定义值只在上限上夹一下：输入过程中不纠正小数字，免得一边打字一边跳。
  // 显示的尺寸和真正导出的尺寸都用这个值，不会对不上。
  const effectiveMaxEdge = Math.min(Math.max(0, Math.round(settings.maxEdge || 0)), MAX_EXPORT_EDGE);
  const target = naturalSize ? scaleToMaxEdge(naturalSize.width, naturalSize.height, effectiveMaxEdge) : null;
  const suggestedName = exportFileName(
    item.savedPath?.split(/[\\/]/).pop() || `image-${item.mode}-${item.id.slice(0, 8)}`,
    encodeFormat,
  );

  const formatOptions = useMemo(() => {
    const formats: ExportFormat[] = webpOK ? ["origin", "jpeg", "webp", "png"] : ["origin", "jpeg", "png"];
    return formats.map((value) => ({ value, label: FORMAT_LABELS[value] })) satisfies SegOption<ExportFormat>[];
  }, [webpOK]);

  // 打开就把原图解好，拿真实像素尺寸；关掉时释放临时地址。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const source = await loadSourceURL(item);
        const img = await decodeImage(source.url);
        if (cancelled) {
          if (source.revoke) URL.revokeObjectURL(source.url);
          return;
        }
        sourceRef.current = { img, url: source.url, revoke: source.revoke };
        setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
      } catch (error: any) {
        if (!cancelled) setLoadError(String(error?.message ?? error));
      }
    })();
    return () => {
      cancelled = true;
      const held = sourceRef.current;
      sourceRef.current = null;
      if (held?.revoke) URL.revokeObjectURL(held.url);
    };
  }, [item]);

  // WebP 编不了却记着 WebP（换了台机器 / 换了系统），退回原格式。
  useEffect(() => {
    if (!webpOK && settings.format === "webp") setSettings((prev) => ({ ...prev, format: "origin" }));
  }, [settings.format, webpOK]);

  function patch(next: Partial<typeof settings>) {
    setSettings((prev) => ({ ...prev, ...next }));
  }

  function pickEdge(choice: MaxEdgeChoice) {
    setEdgeChoice(choice);
    if (choice === "custom") {
      // 从「不限」切到自定义时给个起点，不然框里是空的。
      if (settings.maxEdge <= 0) patch({ maxEdge: naturalSize ? Math.max(MIN_EXPORT_EDGE, Math.max(naturalSize.width, naturalSize.height)) : 2048 });
      return;
    }
    patch({ maxEdge: Number(choice) });
  }

  async function runExport() {
    const held = sourceRef.current;
    if (busy || !held || !target) return;
    setBusy(true);
    try {
      const b64 = encodeToBase64(held.img, target, encodeFormat, settings.quality);
      const saved = await saveImageForPlatform(b64, suggestedName, SaveImageAs);
      persistExportSettings(settings);
      if (saved) pushToast(`已导出:${saved.split(/[\\/]/).pop()}`, "success");
      onClose();
    } catch (error: any) {
      pushToast(`导出失败:${error?.message ?? error}`, "error", 6000);
    } finally {
      setBusy(false);
    }
  }

  return (
    <WbDialog
      open
      onClose={onClose}
      title="导出图片"
      icon={<Download />}
      width={520}
      footer={(
        <>
          <button
            type="button"
            className="wb-btn-primary is-plain"
            disabled={busy || !target || !!loadError}
            onClick={() => void runExport()}
          >
            {busy ? "导出中..." : "导出"}
          </button>
          <button type="button" className="wb-btn" onClick={onClose}>取消</button>
        </>
      )}
    >
      <section className="wb-export">
        <div className="wb-field">
          <span className="wb-lbl">格式</span>
          <Seg size="sm" fill ariaLabel="导出格式" value={settings.format} options={formatOptions} onChange={(next) => patch({ format: next })} />
          {!webpOK ? <span className="wb-hint">当前运行环境编不出 WebP，这个选项已隐藏</span> : null}
        </div>

        <div className="wb-field">
          {usesQuality ? (
            <>
              <div className="wb-row">
                <span className="wb-lbl">质量</span>
                <span className="wb-hint wb-num">{settings.quality}</span>
              </div>
              <input
                type="range"
                min={MIN_EXPORT_QUALITY}
                max={MAX_EXPORT_QUALITY}
                step={1}
                value={settings.quality}
                aria-label="导出质量"
                onChange={(event) => patch({ quality: Number(event.target.value) })}
              />
            </>
          ) : (
            <>
              <span className="wb-lbl">质量</span>
              <span className="wb-hint">PNG 是无损的，没有质量可调</span>
            </>
          )}
        </div>

        <div className="wb-field">
          <span className="wb-lbl">最长边</span>
          <Seg size="sm" fill ariaLabel="最长边" value={edgeChoice} options={MAX_EDGE_OPTIONS} onChange={pickEdge} />
          {edgeChoice === "custom" ? (
            <input
              className="wb-input wb-export-edge"
              type="number"
              min={MIN_EXPORT_EDGE}
              max={MAX_EXPORT_EDGE}
              step={1}
              value={settings.maxEdge || ""}
              aria-label="自定义最长边"
              onChange={(event) => patch({ maxEdge: Number(event.target.value) })}
            />
          ) : null}
        </div>

        <div className="wb-export-out">
          {loadError ? (
            <span className="wb-export-bad">{loadError}</span>
          ) : !naturalSize || !target ? (
            <span className="wb-hint"><LoaderCircle className="wb-sm wb-spin" />正在读取原图...</span>
          ) : (
            <>
              <span className="wb-hint">
                原图 <span className="wb-num">{naturalSize.width}×{naturalSize.height}</span>
                {" → "}
                导出 <span className="wb-num">{target.width}×{target.height}</span>
              </span>
              <span className="wb-hint wb-num">.{exportExtension(encodeFormat)}</span>
            </>
          )}
        </div>

        <SettingsNote>
          缩放只缩不放，原图比上限小就按原尺寸导出。导出不会动画布和历史里的原图。
        </SettingsNote>
      </section>
    </WbDialog>
  );
}
