import { Tag } from "lucide-react";
import { SOURCE_ROLE_OPTIONS, sourceRoleOption, type SourceRoleId } from "../../../lib/sourceRoles";
import { Flyout, MenuHeader, MenuItem, MenuSeparator, cx, useFlyout } from "./wbPrimitives";
import "./wb-edit-inputs.css";

// 源图条上每张参考图右下角那个分工标签：没选时悬停才露出来，选了就一直显示。
// 只给第 2 张起的参考图用，第 1 张是要改的原图。
export function WbSourceRolePicker({
  label,
  role,
  onPick,
}: {
  label: string;
  role?: SourceRoleId;
  onPick: (role: SourceRoleId | null) => void;
}) {
  const flyout = useFlyout();
  const current = sourceRoleOption(role);

  function pick(next: SourceRoleId | null) {
    onPick(next);
    flyout.close();
  }

  return (
    <>
      <button
        type="button"
        ref={flyout.anchorRef}
        className={cx("wb-ref-role", current && "is-set")}
        aria-haspopup
        aria-expanded={flyout.open}
        aria-label={current ? `${label}分工：${current.label}，点击更换` : `给${label}选分工`}
        data-tip={`参考图分工|${current ? current.label : "让这张只学画风、构图或光影"}`}
        onClick={(event) => {
          // 缩略图本身点了是在画布查看，别一起触发。
          event.stopPropagation();
          flyout.toggle();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") event.stopPropagation();
        }}
      >
        {current ? <span>{current.tag}</span> : <Tag />}
      </button>
      <Flyout
        anchorRef={flyout.anchorRef}
        open={flyout.open}
        onClose={flyout.close}
        align="end"
        ariaLabel={`${label}的分工`}
      >
        <MenuHeader>{label}只学什么</MenuHeader>
        <MenuItem checked={!current} onSelect={() => pick(null)}>不指定</MenuItem>
        <MenuSeparator />
        {SOURCE_ROLE_OPTIONS.map((option) => (
          <MenuItem
            key={option.id}
            checked={current?.id === option.id}
            onSelect={() => pick(option.id)}
          >
            {option.label}
          </MenuItem>
        ))}
      </Flyout>
    </>
  );
}
