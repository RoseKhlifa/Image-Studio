import type { HistoryItem } from "../../types/domain";
import { useImageDragOut } from "./useImageDragOut";

// 旧界面画布和结果网格上的「拖出复制」手柄。工作台不用它：画布上由工具栏的
// 「复制图片」按钮负责拖出，结果网格的格子本身就能拖。
export function DragExportHandle({
  item,
  className = "",
  sourceURL,
}: {
  item: HistoryItem;
  className?: string;
  sourceURL?: string | null;
}) {
  const dragOut = useImageDragOut(item, sourceURL);
  if (!dragOut) return null;
  const { spec, props } = dragOut;

  const classes = ["image-drag-export", className].filter(Boolean).join(" ");
  const label = "拖到文件夹复制";

  return (
    <a
      href={spec.href}
      download={spec.fileName}
      draggable={props.draggable}
      className={classes}
      title={`${label} · ${spec.fileName}`}
      aria-label={`${label} · ${spec.fileName}`}
      onMouseDown={(event) => {
        // 画布上按下会开始平移，手柄自己的按下不往外传。
        event.stopPropagation();
        props.onMouseDown(event);
      }}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDragStart={props.onDragStart}
      onDragEnd={props.onDragEnd}
    >
      拖出复制
    </a>
  );
}
