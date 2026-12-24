import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Check, ChevronLeft, Pencil, RotateCcw } from "lucide-react";
import { Modal } from "../../../../components/common/Modal";
import { useStudioStore } from "../../../../state/studioStore";
import { useThemeColor } from "../useThemeColor";
import { THEME_COLORS, applyThemeColor, resolveThemeColor, type StoredThemeColor } from "../themeColors";
import logo from "../brand-icon.png";
import cat from "../samples/cat-sq.jpg";
import "./library.css";

export function AppearanceSettings({ onClose }: { onClose: () => void }) {
  const [saved, choose] = useThemeColor();
  const [draft, setDraft] = useState<StoredThemeColor>(saved);
  const theme = useStudioStore((s) => s.theme);
  const scale = useStudioStore((s) => s.fontScale);
  const preview = useRef<HTMLDivElement>(null);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useLayoutEffect(() => {
    const root = document.documentElement;
    function update() {
      const value = root.classList.contains("dark");
      setDark(value);
      if (preview.current) applyThemeColor(resolveThemeColor(draft), preview.current, value);
    }
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [draft, theme]);
  const custom = draft.custom || saved.custom || "#3d5a80";
  const customTone = resolveThemeColor({ id: "custom", custom })[dark ? "dark" : "light"];
  return (
    <Modal
      open
      width={520}
      onClose={onClose}
      backdropClassName="isc-look-back"
      cardClassName="isc-look-card"
      bodyClassName="isc-look"
    >
      <header>
        <button aria-label="返回" onClick={onClose}>
          <ChevronLeft size={20} />
        </button>
        外观
      </header>
      <div className="isc-look-scroll">
        <section className="isc-look-preview" ref={preview}>
          <small>预览</small>
          <span>画一只戴帽子的橘猫</span>
          <div>
            <img src={logo} alt="" />
            <img src={cat} alt="戴帽子的橘猫" />
          </div>
          <div>
            <b>
              <Pencil size={16} />
              接着改
            </b>
            <b>
              <RotateCcw size={16} />
              再画一次
            </b>
          </div>
          <div>
            <span>说说你想要什么画面…</span>
            <strong>1:1 · 2K · 2 张</strong>
            <b>
              <ArrowUp size={18} />
            </b>
          </div>
        </section>
        <section>
          <b>主题色</b>
          <small>点一下试试，确认后应用到所有按钮和选中状态</small>
          <div className="isc-swatches">
            {THEME_COLORS.map((color) => {
              const tone = dark ? color.dark : color.light;
              return (
                <button
                  key={color.id}
                  aria-pressed={draft.id === color.id}
                  onClick={() => setDraft({ id: color.id, custom })}
                >
                  <i style={{ background: tone.color, color: tone.on }}>
                    {draft.id === color.id && <Check size={18} />}
                  </i>
                  {color.name}
                </button>
              );
            })}
            <label>
              <input
                type="color"
                value={custom}
                onChange={(e) => setDraft({ id: "custom", custom: e.target.value })}
              />
              <i style={{ background: customTone.color, color: customTone.on }}>
                {draft.id === "custom" ? <Check size={18} /> : <Pencil size={16} />}
              </i>
              自己调
            </label>
          </div>
        </section>
        <section>
          <b>深浅</b>
          <small>深色模式在晚上看更舒服</small>
          <div className="isc-library-tabs">
            {(["system", "light", "dark"] as const).map((mode, i) => (
              <button
                key={mode}
                aria-pressed={theme === mode}
                onClick={() => useStudioStore.getState().setTheme(mode)}
              >
                {["跟随系统", "浅色", "深色"][i]}
              </button>
            ))}
          </div>
        </section>
        <section>
          <b>文字大小 · {Math.round(scale * 100)}%</b>
          <small>上面的预览会跟着变</small>
          <label className="isc-scale">
            小
            <input
              type="range"
              aria-label="文字大小"
              min={0.85}
              max={1.15}
              step={0.05}
              value={scale}
              onChange={(e) => useStudioStore.getState().setFontScale(Number(e.target.value))}
            />
            <b>大</b>
          </label>
        </section>
      </div>
      <button
        className="isc-btn"
        data-tone="solid"
        onClick={() => {
          choose(draft.id === "custom" ? draft : { id: draft.id });
          onClose();
        }}
      >
        确认主题色
      </button>
    </Modal>
  );
}
