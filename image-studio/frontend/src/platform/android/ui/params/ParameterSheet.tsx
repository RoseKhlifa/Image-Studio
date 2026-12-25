import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { STYLE_CHIPS } from "../../../../components/panel/panelOptions";
import { ParameterPresetsSection } from "../../../../components/panel/ParameterPresetsSection";
import { LoopGenerationSection } from "../../../../components/panel/LoopGenerationSection";
import { findMatchingPresetId } from "../../../../lib/presets";
import { AndroidAdvancedSection } from "../../AndroidAdvancedSection";
import { ANDROID_BATCH_COUNT_OPTIONS } from "../../parameters/parameterOptions";
import { useChat, type Section } from "../contracts";
import cyberpunk from "../samples/style-cyberpunk.jpg";
import anime from "../samples/style-anime.jpg";
import illust from "../samples/style-illust.jpg";
import render3d from "../samples/style-3d.jpg";
import chinese from "../samples/style-chinese.jpg";
import { useParameters } from "./useParameters";
import "./params.css";

const uses: Record<string, string> = { "1:1": "头像", "2:3": "竖版", "9:16": "壁纸", "3:2": "横版", "16:9": "电脑" };
const notes: Record<string, string> = { auto: "默认", "1k": "出图快", "2k": "推荐", "4k": "超清·慢" };
const styleThumbs: Record<string, string> = {
  cyberpunk,
  anime,
  illust,
  "3d": render3d,
  chinese,
};
const styles = [{ id: "", label: "默认", hint: "不指定风格" }, ...STYLE_CHIPS];

export function ParameterSheet({ section }: { section: Section }) {
  const { nav, width } = useChat();
  const p = useParameters();
  const [presets, setPresets] = useState(false);
  const [expanded, setExpanded] = useState(section === "advanced");
  const [editor, setEditor] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const selected = p.selectedPresetId ?? findMatchingPresetId(p.presets, p);
  const preset = p.presets.find(item => item.id === selected);
  useLayoutEffect(() => {
    if (section === "advanced") setExpanded(true);
    if (section !== "size") sheet.current?.querySelector(`[data-section="${section}"]`)?.scrollIntoView({ block: "start" });
  }, [section]);
  useLayoutEffect(() => {
    if (expanded) sheet.current?.querySelector('[data-section="advanced"]')?.scrollIntoView({ block: "start" });
  }, [expanded]);

  useLayoutEffect(() => {
    // Keep a selected custom ratio or off-screen style visible without moving the sheet.
    for (const row of sheet.current?.querySelectorAll<HTMLElement>(".isc-ratios, .isc-param-styles") ?? []) {
      const current = row.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!current) continue;
      const offset = current.getBoundingClientRect().left - row.getBoundingClientRect().left;
      if (offset < 0 || offset + current.offsetWidth > row.clientWidth) {
        row.scrollLeft += offset - (row.clientWidth - current.offsetWidth) / 2;
      }
    }
  }, [p.activeAspect, p.styleTag]);

  return <>
    <div className="isc-scrim" aria-hidden="true" onClick={nav.close} />
    <div ref={sheet} role="dialog" aria-modal="true" aria-label="生成参数" className="isc-sheet isc-params" data-side={width === "expanded"}>
      <button type="button" className="isc-param-dismiss" aria-label="关闭生成参数" onClick={nav.close}>
        {width === "expanded" ? <X size={18} /> : <span className="isc-handle" />}
      </button>
      <header className="isc-param-head">
        <h2>生成参数</h2>
        <button type="button" aria-expanded={presets} onClick={() => setPresets(!presets)}>
          <span>预设：{preset?.name ?? "默认"}</span><ChevronDown size={14} />
        </button>
      </header>
      {presets && <ParameterPresetsSection variant="android" />}
      <section className="isc-param-group" data-section="size">
        <div className="isc-param-title"><b>比例</b>
          {p.sources.length > 0 && <button type="button" aria-pressed={p.following} onClick={p.toggleFollow}>跟随源图</button>}
          {p.custom && !p.following && <button type="button" onClick={p.openCustomAspectRatioModal}>自定义</button>}
        </div>
        {p.following ? <p>按第一张源图的比例出图</p> : <div className="isc-ratios">
          {p.aspects.map(({ value, label, auto, w, h }) =>
            <button type="button" key={value} aria-pressed={value === p.activeAspect} onClick={() => p.selectAspect(value)}>
              <i style={{ width: Math.round(w * 0.84), height: Math.round(h * 0.84), borderStyle: auto ? "dashed" : "solid" }} />
              <b>{auto ? "自动" : label}</b><small>{auto ? "跟随模型" : uses[label] ?? "自定义"}</small>
            </button>)}
        </div>}
      </section>
      <section className="isc-param-group">
        <div className="isc-param-title"><b>分辨率</b><span className="isc-num">{p.pixelLabel}</span></div>
        <div className="isc-param-segments">
          {p.resolutions.map(value => <button type="button" key={value} aria-pressed={value === p.activeResolution} onClick={() => p.selectResolution(value)}>
            <b>{value === "auto" ? "自动" : value.toUpperCase()}</b><small>{notes[value]}</small>
          </button>)}
        </div>
      </section>
      <section className="isc-param-group" data-section="quality">
        <div className="isc-param-title"><b>质量</b>{p.qualities.some(q => q.value === "high") && <span>精修更细腻，也更慢</span>}</div>
        <div className="isc-param-segments isc-param-quality">
          {p.qualities.map(({ value, label }) => <button type="button" key={value} aria-pressed={value === p.quality} onClick={() => p.setField("quality", value)}>{label}</button>)}
        </div>
      </section>
      <section className="isc-param-group" data-section="style">
        <div className="isc-param-title"><b>风格</b></div>
        <div className="isc-param-styles">
          {styles.map(({ id, label, hint }) => {
            const thumb = styleThumbs[id];
            return <button type="button" key={id} title={hint} aria-pressed={id === p.styleTag} onClick={() => p.setField("styleTag", id === p.styleTag ? "" : id)}>
              {thumb
                ? <img decoding="async" loading="lazy" src={thumb} alt="" />
                : <span className="isc-style-none"><X size={16} /></span>}
              {label}
            </button>;
          })}
        </div>
      </section>
      <section className="isc-param-group" data-section="count">
        <div className="isc-param-title"><b>张数</b><span>{p.loopGeneration.enabled ? `已开启${p.countLabel}，替代下方张数` : "一次多出几张好挑"}</span></div>
        <div className="isc-param-count">
          {ANDROID_BATCH_COUNT_OPTIONS.map(({ value }) => <button type="button" key={value} disabled={p.loopGeneration.enabled} aria-pressed={value === p.batchCount} onClick={() => p.setField("batchCount", value)}>{value}</button>)}
        </div>
      </section>
      <section className="isc-param-group" data-section="advanced">
        <button type="button" className="isc-param-link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <b>高级设置</b><span>格式、{p.precise && "精确尺寸、"}Seed、循环出图</span>
          {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        {expanded && <div className="isc-param-details">
          {p.precise && !p.following && <button type="button" className="isc-param-link" onClick={p.openCustomSizeModal}>
            <b>精确尺寸</b><span>{p.pixelLabel || "自动"}</span><ChevronRight size={16} />
          </button>}
          <AndroidAdvancedSection {...p} advancedOpen={editor} setAdvancedOpen={setEditor}
            setField={p.setField as React.ComponentProps<typeof AndroidAdvancedSection>["setField"]} />
          <LoopGenerationSection value={p.loopGeneration} onChange={value => p.setField("loopGeneration", value)} />
        </div>}
      </section>
    </div>
  </>;
}
