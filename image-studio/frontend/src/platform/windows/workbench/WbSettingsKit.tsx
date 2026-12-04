import type React from "react";
import { ChevronDown, Info, OctagonAlert, TriangleAlert } from "lucide-react";
import { cx, Switch } from "./wbPrimitives";

// Windows 11 settings building blocks for the settings dialog and other card
// lists. Markup follows the approved demo (.tmp/ui-demo, "settings dialog"):
//
//   <SettingsPage>
//     <SettingsSub title="渠道" actions={<button className="wb-btn is-sm">…</button>} />
//     <SettingsGroup>
//       <SettingCard icon={<Globe />} title="代理服务器" description="…">
//         <SettingSelect value={mode} options={…} onChange={…} label="代理服务器" />
//       </SettingCard>
//       <SettingExpander icon={<SlidersHorizontal />} title="兼容与传输" description="…">
//         <SettingRow title="传输" description="…"><SettingSelect … /></SettingRow>
//       </SettingExpander>
//     </SettingsGroup>
//     <SettingsFooter><button className="wb-btn">保存</button></SettingsFooter>
//   </SettingsPage>
//
// Controls go in the children of SettingCard / SettingRow (right side). Plain
// inputs use <input className="wb-input" />: 260px wide in a card, 200px in an
// expander row; add "is-short" for a 76px number box, or pass style={{ width }}.

type SettingTextProps = {
  title: React.ReactNode;
  description?: React.ReactNode;
  // Description in Geist Mono (paths, URLs, versions).
  mono?: boolean;
  tone?: "warn" | "danger" | "ok";
  titleId?: string;
};

function SettingText({ title, description, mono, tone, titleId }: SettingTextProps) {
  return (
    <span className="wb-sc-text">
      <span className="wb-sc-t" id={titleId}>{title}</span>
      {description ? <span className={cx("wb-sc-d", mono && "wb-num", tone && `is-${tone}`)}>{description}</span> : null}
    </span>
  );
}

export function SettingsPage({ children, className, hidden }: { children: React.ReactNode; className?: string; hidden?: boolean }) {
  return <section className={cx("wb-spage", className)} hidden={hidden}>{children}</section>;
}

// Small section heading between groups, with optional buttons on the right.
export function SettingsSub({ title, actions, id }: { title: React.ReactNode; actions?: React.ReactNode; id?: string }) {
  return (
    <div className="wb-s-sub">
      <h4 id={id}>{title}</h4>
      {actions ? <div className="wb-s-sub-acts">{actions}</div> : null}
    </div>
  );
}

// Cards stacked 3px apart.
export function SettingsGroup({ children, label }: { children: React.ReactNode; label?: string }) {
  return <div className="wb-scards" role={label ? "group" : undefined} aria-label={label}>{children}</div>;
}

// One setting: 18px icon, title + description, control on the right.
// indent: no icon but keep the text aligned with the cards around it.
export function SettingCard({
  icon,
  indent,
  children,
  className,
  id,
  ...text
}: SettingTextProps & {
  icon?: React.ReactNode;
  indent?: boolean;
  children?: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div id={id} className={cx("wb-scard", className)}>
      {icon ?? (indent ? <span className="wb-sc-pad" aria-hidden="true" /> : null)}
      <SettingText {...text} />
      {children ? <div className="wb-sc-ctl">{children}</div> : null}
    </div>
  );
}

// A card that folds open to reveal SettingRow children. value: read-only
// summary shown while closed (never put controls in the summary).
export function SettingExpander({
  icon,
  value,
  defaultOpen,
  children,
  className,
  id,
  ...text
}: SettingTextProps & {
  icon?: React.ReactNode;
  value?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <details id={id} className={cx("wb-sexp", className)} open={defaultOpen || undefined}>
      <summary className="wb-scard">
        {icon}
        <SettingText {...text} />
        {value !== undefined && value !== null && value !== "" ? <span className="wb-sexp-val">{value}</span> : null}
        <ChevronDown className="wb-sexp-chev" aria-hidden="true" />
      </summary>
      <div className="wb-sexp-body">{children}</div>
    </details>
  );
}

// A row inside SettingExpander.
export function SettingRow({ children, className, ...text }: SettingTextProps & { children?: React.ReactNode; className?: string }) {
  return (
    <div className={cx("wb-sexp-row", className)}>
      <SettingText {...text} />
      {children ? <div className="wb-sc-ctl">{children}</div> : null}
    </div>
  );
}

// Windows toggle with the 开/关 label on its left.
export function SettingSwitch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <span className="wb-sw">
      <span aria-hidden="true">{checked ? "开" : "关"}</span>
      <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </span>
  );
}

export type SettingSelectOption<T extends string> = { value: T; label: string; disabled?: boolean };

// Native select styled as a Windows combo box. 260px in a card, 200px in an
// expander row; width overrides both.
export function SettingSelect<T extends string>({
  value,
  options,
  onChange,
  label,
  width,
  disabled,
  className,
}: {
  value: T;
  options: ReadonlyArray<SettingSelectOption<T>>;
  onChange: (next: T) => void;
  label: string;
  width?: number;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <span className={cx("wb-sel", className)} style={width ? { width } : undefined}>
      <select className="wb-select" aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>
        ))}
      </select>
      <ChevronDown className="wb-xs" aria-hidden="true" />
    </span>
  );
}

// Buttons under a page or group, right-aligned; start: status text on the left.
export function SettingsFooter({ children, start }: { children: React.ReactNode; start?: React.ReactNode }) {
  return (
    <div className="wb-s-foot">
      {start ? <div className="wb-s-foot-start">{start}</div> : null}
      {children}
    </div>
  );
}

// Inline info bar (WinUI InfoBar look).
export function SettingsNote({
  tone = "info",
  children,
  className,
}: {
  tone?: "info" | "warn" | "danger";
  children: React.ReactNode;
  className?: string;
}) {
  const Icon = tone === "danger" ? OctagonAlert : tone === "warn" ? TriangleAlert : Info;
  return (
    <div className={cx("wb-s-note", tone !== "info" && `is-${tone}`, className)} role={tone === "info" ? undefined : "note"}>
      <Icon aria-hidden="true" />
      <div className="wb-s-note-body">{children}</div>
    </div>
  );
}
