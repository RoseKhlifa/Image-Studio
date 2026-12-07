import { ChevronDown } from "lucide-react";
import { SOURCE_ROLE_OPTIONS, sourceRoleOption, type SourceRoleId } from "../../../lib/sourceRoles";
import { Flyout, MenuHeader, MenuItem, MenuSeparator, cx, useFlyout } from "./wbPrimitives";
import "./wb-edit-inputs.css";

// 参考图缩略图左下角的角标，本身就是分工菜单的按钮：没选分工时写「参考 N」，
// 选了就换成「N·画风」这样的强调色小标签。缩略图只有 56px 宽，放不下第二个
// 标签，所以不另起一个。第 1 张是要改的原图，不用它。
export function WbSourceRolePicker({
  index,
  label,
  role,
  onPick,
}: {
  index: number;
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
        className={cx("wb-tag wb-ref-badge wb-ref-role", current && "is-set")}
        aria-haspopup
        aria-expanded={flyout.open}
        aria-label={current ? `${label}，分工：${current.label}，点击更换` : `${label}，点击选分工`}
        data-tip={current
          ? `${label} · ${current.label}|点击更换或取消分工`
          : `${label}|点击选分工：只学画风、构图或光影`}
        onClick={(event) => {
          // 缩略图本身点了是在画布查看，别一起触发。
          event.stopPropagation();
          flyout.toggle();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") event.stopPropagation();
        }}
      >
        {current ? `${index}·${current.tag}` : label}
        <ChevronDown aria-hidden="true" />
      </button>
      <Flyout
        anchorRef={flyout.anchorRef}
        open={flyout.open}
        onClose={flyout.close}
        align="start"
        ariaLabel={`${label}的分工`}
      >
        <MenuHeader>{label} 只学什么</MenuHeader>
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
