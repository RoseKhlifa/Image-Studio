import { Group, Layer, Line, Rect } from "react-konva";
import { outpaintFrameRect, outpaintHandlePoints, type OutpaintInsets, type OutpaintSize } from "../../lib/outpaint";

// 扩图的画框。坐标系和画布一样：原图左上角是 0,0，画框往外是负数。
// 框外压暗，框和原图之间的新增区域铺一层淡色，四边四角各一个把手。
const FRAME = "#4d8dff";
const DIM = "rgba(0, 0, 0, 0.56)";
const NEW_AREA = "rgba(77, 141, 255, 0.1)";

export function OutpaintFrameLayer({
  image,
  insets,
  viewScale,
  viewport,
  activeHandle,
}: {
  image: OutpaintSize;
  insets: OutpaintInsets;
  viewScale: number;
  // 可见区域（画布坐标系），框外压暗的四块就铺到这里。
  viewport: { x: number; y: number; width: number; height: number };
  activeHandle?: string | null;
}) {
  const scale = viewScale > 0 ? viewScale : 1;
  const frame = outpaintFrameRect(image, insets);
  const frameRight = frame.x + frame.width;
  const frameBottom = frame.y + frame.height;
  // 可见区域要盖住整个舞台，再往外留一截，缩放时也不会露边。
  const pad = Math.max(viewport.width, viewport.height) / scale;
  const left = -viewport.x / scale - pad;
  const top = -viewport.y / scale - pad;
  const right = (viewport.width - viewport.x) / scale + pad;
  const bottom = (viewport.height - viewport.y) / scale + pad;
  const stroke = 1.5 / scale;
  const handle = 9 / scale;

  return (
    <Layer listening={false}>
      <Group>
        <Rect x={left} y={top} width={right - left} height={frame.y - top} fill={DIM} />
        <Rect x={left} y={frameBottom} width={right - left} height={bottom - frameBottom} fill={DIM} />
        <Rect x={left} y={frame.y} width={frame.x - left} height={frame.height} fill={DIM} />
        <Rect x={frameRight} y={frame.y} width={right - frameRight} height={frame.height} fill={DIM} />
      </Group>
      {/* 新增区域：画框减去原图，分成上下左右四条。 */}
      <Group>
        <Rect x={frame.x} y={frame.y} width={frame.width} height={insets.top} fill={NEW_AREA} />
        <Rect x={frame.x} y={image.height} width={frame.width} height={insets.bottom} fill={NEW_AREA} />
        <Rect x={frame.x} y={0} width={insets.left} height={image.height} fill={NEW_AREA} />
        <Rect x={image.width} y={0} width={insets.right} height={image.height} fill={NEW_AREA} />
      </Group>
      {/* 原图边界：虚线，让人看清原图在框里的位置。 */}
      <Rect
        x={0}
        y={0}
        width={image.width}
        height={image.height}
        stroke={FRAME}
        strokeWidth={stroke}
        dash={[6 / scale, 5 / scale]}
      />
      <Rect
        x={frame.x}
        y={frame.y}
        width={frame.width}
        height={frame.height}
        stroke={FRAME}
        strokeWidth={2 / scale}
      />
      {/* 三分线：对齐构图用，淡一点。 */}
      <Group opacity={0.35}>
        <Line points={[frame.x + frame.width / 3, frame.y, frame.x + frame.width / 3, frameBottom]} stroke={FRAME} strokeWidth={stroke / 2} />
        <Line points={[frame.x + (frame.width * 2) / 3, frame.y, frame.x + (frame.width * 2) / 3, frameBottom]} stroke={FRAME} strokeWidth={stroke / 2} />
        <Line points={[frame.x, frame.y + frame.height / 3, frameRight, frame.y + frame.height / 3]} stroke={FRAME} strokeWidth={stroke / 2} />
        <Line points={[frame.x, frame.y + (frame.height * 2) / 3, frameRight, frame.y + (frame.height * 2) / 3]} stroke={FRAME} strokeWidth={stroke / 2} />
      </Group>
      {outpaintHandlePoints(frame).map((spot) => (
        <Rect
          key={spot.handle}
          x={spot.x - handle / 2}
          y={spot.y - handle / 2}
          width={handle}
          height={handle}
          cornerRadius={2 / scale}
          fill={activeHandle === spot.handle ? FRAME : "#ffffff"}
          stroke={FRAME}
          strokeWidth={stroke}
        />
      ))}
    </Layer>
  );
}
