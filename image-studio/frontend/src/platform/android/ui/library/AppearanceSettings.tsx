import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Check, ChevronLeft, Pencil, RefreshCw } from "lucide-react";
import { Modal } from "../../../../components/common/Modal";
import { useStudioStore } from "../../../../state/studioStore";
import { useThemeColor } from "../useThemeColor";
import { THEME_COLORS, applyThemeColor, resolveThemeColor } from "../themeColors";
import logo from "../brand-icon.png";
import cat from "../samples/scene-pet.jpg";
import "./library.css";

export function AppearanceSettings({ onClose }: { onClose: () => void }) {
  const [saved, choose] = useThemeColor();
  const theme = useStudioStore((s) => s.theme);
  const scale = useStudioStore((s) => s.fontScale);
  const preview = useRef<HTMLDivElement>(null);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useLayoutEffect(() => {
    const root = document.documentElement;
    function update() {
      const value = root.classList.contains("dark");
      setDark(value);
      if (preview.current) applyThemeColor(resolveThemeColor(saved), preview.current, value);
    }
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [saved, theme]);
  const custom = saved.custom || "#3d5a80";
  const pct = Math.min(100, Math.max(0, Math.round(((scale - 0.85) / 0.3) * 100)));
  return (
    <Modal
      open
      width={520}
      onClose={onClose}
      backdropClassName="isc-look-back"
      cardClassName="isc-look-card"
      bodyClassName="isc-look"
    >
      <header className="isc-look-head">
        <button type="button" aria-label="返回" onClick={onClose}>
          <ChevronLeft size={20} />
        </button>
        <h2>外观</h2>
      </header>
      <div className="isc-look-scroll">
        <section className="isc-look-preview" ref={preview}>
          <span className="isc-pv-cap">预览</span>
          <div className="isc-pv-row">
            <div className="isc-pv-bubble">画一只戴帽子的橘猫</div>
          </div>
          <div className="isc-pv-row">
            <span className="isc-pv-av"><img src={logo} alt="" /></span>
            <img className="isc-pv-img" src={cat} alt="戴帽子的橘猫" />
          </div>
          <div className="isc-pv-actions">
            <span className="isc-pv-btn isc-pv-main">
              <Pencil size={14} />接着改
            </span>
            <span className="isc-pv-btn isc-pv-line">
              <RefreshCw size={14} />再画一次
            </span>
          </div>
          <div className="isc-pv-input">
            <span className="isc-pv-ph">说说你想要什么画面…</span>
            <span className="isc-pv-chip">1:1 · 2K · 2 张</span>
            <span className="isc-pv-send">
              <ArrowUp size={16} />
            </span>
          </div>
        </section>
        <section className="isc-group-card">
          <h3>主题色</h3>
          <p>按钮和选中状态的颜色，点一下就能在上面看到效果</p>
          <div className="isc-swatches">
            {THEME_COLORS.map((color) => {
              const tone = dark ? color.dark : color.light;
              const active = saved.id === color.id;
              return (
                <button
                  type="button"
                  key={color.id}
                  aria-pressed={active}
                  onClick={() => choose({ id: color.id })}
                >
                  <i style={{ background: tone.color, color: tone.on }}>
                    {active && <Check size={16} strokeWidth={2.2} />}
                  </i>
                  {color.name}
                </button>
              );
            })}
            <label className="isc-sw-custom" data-selected={saved.id === "custom"}>
              <input
                type="color"
                aria-label="自己调"
                value={custom}
                onChange={(e) => choose({ id: "custom", custom: e.target.value })}
              />
              <i>
                {saved.id === "custom" && <Check size={16} strokeWidth={2.2} />}
              </i>
              自己调
            </label>
          </div>
        </section>
        <section className="isc-group-card">
          <h3>深浅</h3>
          <p>深色模式在晚上看更舒服</p>
          <div className="isc-library-tabs">
            {(["system", "light", "dark"] as const).map((mode, i) => (
              <button
                type="button"
                key={mode}
                aria-pressed={theme === mode}
                onClick={() => useStudioStore.getState().setTheme(mode)}
              >
                {["跟随系统", "浅色", "深色"][i]}
              </button>
            ))}
          </div>
        </section>
        <section className="isc-group-card">
          <h3>文字大小</h3>
          <p>上面的预览会跟着变</p>
          <label className="isc-scale">
            <small>小</small>
            <span className="isc-track">
              <span className="isc-track-fill" style={{ width: `${pct}%` }} />
              <i style={{ left: `${pct}%` }} />
              <input
                type="range"
                aria-label="文字大小"
                min={0.85}
                max={1.15}
                step={0.05}
                value={scale}
                onChange={(e) => useStudioStore.getState().setFontScale(Number(e.target.value))}
              />
            </span>
            <b>大</b>
          </label>
        </section>
      </div>
    </Modal>
  );
}
