import { useEffect, useRef, useState } from "react";
import { historyFullSrc, historyPreviewSrc, useBlobURL } from "../../../lib/images";
import type { HistoryItem, SourceImage } from "../../../types/domain";

type Item = HistoryItem | SourceImage;

// Older records and virtual files can have only the original. Decode those
// close to the viewport and keep just a display-sized copy in the list.
async function downsample(src: string, edge: number) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.9));
}

export function ThumbnailImage({ item, readPhoto }: { item: Item; readPhoto?: (path: string) => Promise<string> }) {
  const ref = useRef<HTMLImageElement>(null);
  const blob = "previewBlob" in item ? item.previewBlob : null;
  const preview = useBlobURL(item.previewUrl ? null : blob);
  const [small, setSmall] = useState<Blob | null>(null);
  const url = useBlobURL(small);
  const { imageB64, imageBlob, previewUrl } = item;
  const path = "path" in item ? item.path : undefined;
  const fullUrl = "fullUrl" in item ? item.fullUrl : undefined;
  const imageId = "imageId" in item ? item.imageId : undefined;
  useEffect(() => {
    setSmall(null);
    const node = ref.current;
    if (!node || previewUrl || blob || typeof IntersectionObserver === "undefined") return;
    let active = true;
    async function load(edge: number) {
      const data = !imageB64 && !imageBlob && path && readPhoto ? await readPhoto(path) : imageB64;
      if (!active) return;
      const object = imageBlob ? URL.createObjectURL(imageBlob) : null;
      const src = historyPreviewSrc({ imageB64: data }, object) || historyFullSrc({ fullUrl, imageId }, null);
      if (!src) return;
      try {
        const result = await downsample(src, edge);
        if (active) setSmall(result);
      } finally {
        if (object) URL.revokeObjectURL(object);
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      const edge = Math.max(node.clientWidth, node.clientHeight) * devicePixelRatio;
      void load(Math.min(960, Math.max(96, Math.ceil(edge))))
        .catch(() => { /* The original may have been removed. */ });
    }, { rootMargin: "300px" });
    observer.observe(node);
    return () => { active = false; observer.disconnect(); };
  }, [previewUrl, blob, imageB64, imageBlob, fullUrl, imageId, path, readPhoto]);
  return <img ref={ref} loading="lazy" decoding="async" alt={readPhoto ? "原图" : ""} src={previewUrl || preview || url || undefined} />;
}
