import { useEffect, useRef, useState } from "react";
import type React from "react";
import { FolderOpen, ImagePlus } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { pasteShortcutLabel, submitShortcutLabel } from "../../index";
import { WbScenarioCards } from "./WbScenarioList";

// Prompt starters, same wording as the approved demo.
const SUGGESTIONS: ReadonlyArray<{ label: string; text: string }> = [
  { label: "雨夜霓虹街道", text: "雨夜的霓虹街道，湿润路面倒映着灯牌，电影感，35mm" },
  { label: "白色陶瓷杯", text: "极简产品摄影：白色陶瓷杯，柔和顶光，浅灰背景，大量留白" },
  { label: "水墨远山", text: "国风水墨山水，远山留白，一叶扁舟，宣纸质感" },
];

// Same local line as HitokotoStrip — no network request, one step forward per
// launch, click for another one. HitokotoStrip keeps its own list private, so
// this is a subset of it with the demo's line first.
const QUOTES: readonly string[] = [
  "行到水穷处，坐看云起时。—— 王维《终南别业》",
  "心安即是归处。—— 白居易",
  "纵有疾风起，人生不言弃。—— 《起风了》",
  "我曾踏月而来，只因你在山中。—— 席慕容",
  "山川是不卷收的画轴，日月为我掌灯伴读。—— 余光中",
  "海上月是天上月，眼前人是心上人。—— 张爱玲",
];
const QUOTE_KEY = "image-studio.wb.quote";

function initialQuoteIndex(): number {
  try {
    const stored = Number(window.localStorage.getItem(QUOTE_KEY));
    if (Number.isFinite(stored) && stored >= 0 && stored < QUOTES.length) return (stored + 1) % QUOTES.length;
  } catch {
    // Private mode or blocked storage: start anywhere.
  }
  return Math.floor(Math.random() * QUOTES.length);
}

function rollQuoteIndex(previous: number): number {
  if (QUOTES.length <= 1) return 0;
  const next = Math.floor(Math.random() * QUOTES.length);
  return next === previous ? (next + 1) % QUOTES.length : next;
}

export function WbEmptyState() {
  const importImageFile = useStudioStore((state) => state.importImageFile);
  const setField = useStudioStore((state) => state.setField);
  const fileRef = useRef<HTMLInputElement | null>(null);

  function onFilePick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) void importImageFile(file);
    event.target.value = "";
  }

  function applySuggestion(text: string) {
    setField("prompt", text);
    // Same as the demo: land the caret in the composer right away.
    document.querySelector<HTMLTextAreaElement>(".wb-center textarea")?.focus();
  }

  return (
    <div className="wb-empty">
      {/* 主体和底下那句话分开排：名句跟在主体后面，地方不够时不会压住「试试」那一行。 */}
      <div className="wb-empty-main">
        <div className="wb-empty-ic">
          <ImagePlus />
        </div>
        <h3>从一句话开始</h3>
        <p>在下面写提示词，按 {submitShortcutLabel} 生成。也可以把图片拖进来或按 {pasteShortcutLabel} 粘贴，直接改成图生图。</p>
        <div className="wb-empty-acts">
          <button type="button" className="wb-btn" onClick={() => fileRef.current?.click()}>
            <FolderOpen className="wb-sm" />
            选择本地图片
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            style={{ display: "none" }}
            onChange={onFilePick}
          />
        </div>
        {/* 常做的几件事：选一个就把参数和提示词骨架都设好。 */}
        <WbScenarioCards />
        <div className="wb-sugg">
          <span className="wb-hint">试试</span>
          {SUGGESTIONS.map((suggestion) => (
            <button key={suggestion.label} type="button" className="wb-chip" onClick={() => applySuggestion(suggestion.text)}>
              {suggestion.label}
            </button>
          ))}
        </div>
      </div>
      <WbQuote />
    </div>
  );
}

function WbQuote() {
  const [index, setIndex] = useState(initialQuoteIndex);

  useEffect(() => {
    try {
      window.localStorage.setItem(QUOTE_KEY, String(index));
    } catch {
      // Keep the in-memory line when storage is blocked.
    }
  }, [index]);

  return (
    <div className="wb-quote">
      <button type="button" className="wb-quote-btn" data-tip="换一句" onClick={() => setIndex(rollQuoteIndex)}>
        {QUOTES[index] ?? QUOTES[0]}
      </button>
    </div>
  );
}
