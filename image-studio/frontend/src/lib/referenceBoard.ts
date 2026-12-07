// 参考图拼板：把输入框里的几张参考图拼成一张带 A、B、C 角标的参考板，
// 之后提示词里可以直接写「让 A 穿上 B 的外套」。
//
// 这里是布局计算（几行几列、每格多大、图怎么居中、角标多大），画图在
// renderReferenceBoardDataURL 里。

export const REFERENCE_BOARD_MIN_IMAGES = 2;
export const REFERENCE_BOARD_MAX_IMAGES = 9;
// 整张板最长边不超过这个，太大了白费上传带宽。
export const REFERENCE_BOARD_MAX_SIDE = 2048;
export const REFERENCE_BOARD_LETTERS = "ABCDEFGHI";

// 格子底色：中性灰，图按比例居中以后四周留的边就是这个色。
const CELL_BACKGROUND = "#2b2b2f";
const BADGE_BACKGROUND = "rgba(0, 0, 0, 0.72)";
const BADGE_COLOR = "#ffffff";
const BADGE_FONT_STACK = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

export type BoardSize = { width: number; height: number };

export type BoardRect = { x: number; y: number; width: number; height: number };

export type BoardCell = BoardRect & { letter: string };

export type BoardBadge = {
  size: number;
  font: number;
  radius: number;
  inset: number;
};

export type ReferenceBoardLayout = {
  columns: number;
  rows: number;
  cellWidth: number;
  cellHeight: number;
  width: number;
  height: number;
  cells: BoardCell[];
  badge: BoardBadge;
};

export function referenceBoardLetter(index: number): string {
  return REFERENCE_BOARD_LETTERS[index] ?? "";
}

/** 几张图排几行几列。少于 2 张或多于 9 张都不拼。 */
export function referenceBoardGrid(count: number): { columns: number; rows: number } | null {
  if (!Number.isInteger(count) || count < REFERENCE_BOARD_MIN_IMAGES || count > REFERENCE_BOARD_MAX_IMAGES) {
    return null;
  }
  if (count === 2) return { columns: 2, rows: 1 };
  if (count === 3) return { columns: 3, rows: 1 };
  if (count === 4) return { columns: 2, rows: 2 };
  if (count <= 6) return { columns: 3, rows: 2 };
  return { columns: 3, rows: 3 };
}

/**
 * 每格都是正方形，边长按最长边不超过 2048 算出来。横图竖图混在一起时各自
 * 居中留边，不会被拉变形。
 */
export function referenceBoardLayout(count: number): ReferenceBoardLayout | null {
  const grid = referenceBoardGrid(count);
  if (!grid) return null;
  const { columns, rows } = grid;
  const cell = Math.floor(REFERENCE_BOARD_MAX_SIDE / Math.max(columns, rows));
  const cells: BoardCell[] = [];
  for (let index = 0; index < count; index++) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    cells.push({
      letter: referenceBoardLetter(index),
      x: column * cell,
      y: row * cell,
      width: cell,
      height: cell,
    });
  }
  const badgeSize = Math.max(18, Math.round(cell * 0.14));
  return {
    columns,
    rows,
    cellWidth: cell,
    cellHeight: cell,
    width: columns * cell,
    height: rows * cell,
    cells,
    badge: {
      size: badgeSize,
      font: Math.round(badgeSize * 0.62),
      radius: Math.round(badgeSize * 0.28),
      inset: Math.max(6, Math.round(cell * 0.025)),
    },
  };
}

/** 图按比例缩到格子里居中，不裁切、不拉伸。 */
export function fitImageInCell(image: BoardSize, cell: BoardRect): BoardRect {
  const sourceWidth = Math.max(1, image?.width || 0);
  const sourceHeight = Math.max(1, image?.height || 0);
  const scale = Math.min(cell.width / sourceWidth, cell.height / sourceHeight);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  return {
    x: cell.x + Math.round((cell.width - width) / 2),
    y: cell.y + Math.round((cell.height - height) / 2),
    width,
    height,
  };
}

/** 板子的文件名，例如 2 张是「参考板-A-B.png」。 */
export function referenceBoardName(count: number): string {
  const last = referenceBoardLetter(Math.max(0, count - 1)) || "A";
  return `参考板-A-${last}.png`;
}

/** 点「拼成参考板」时确认框里的说明。 */
export function referenceBoardConfirmMessage(count: number): string {
  const last = referenceBoardLetter(Math.max(0, count - 1)) || "A";
  return `把输入框里的 ${count} 张图拼成一张参考板，图上标好 A 到 ${last}，之后提示词里可以直接写「让 A 穿上 B 的外套」。拼好后输入框里只留这一张参考板，原来的图文件不动。`;
}

function roundedRectPath(
  context: CanvasRenderingContext2D,
  rect: BoardRect,
  radius: number,
): void {
  const limit = Math.min(radius, rect.width / 2, rect.height / 2);
  context.beginPath();
  context.moveTo(rect.x + limit, rect.y);
  context.lineTo(rect.x + rect.width - limit, rect.y);
  context.quadraticCurveTo(rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + limit);
  context.lineTo(rect.x + rect.width, rect.y + rect.height - limit);
  context.quadraticCurveTo(rect.x + rect.width, rect.y + rect.height, rect.x + rect.width - limit, rect.y + rect.height);
  context.lineTo(rect.x + limit, rect.y + rect.height);
  context.quadraticCurveTo(rect.x, rect.y + rect.height, rect.x, rect.y + rect.height - limit);
  context.lineTo(rect.x, rect.y + limit);
  context.quadraticCurveTo(rect.x, rect.y, rect.x + limit, rect.y);
  context.closePath();
}

function loadImageElement(source: string): Promise<HTMLImageElement> {
  if (typeof Image === "undefined") return Promise.reject(new Error("当前环境不能解码图片"));
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("无法解码要拼板的图片"));
    image.src = source;
  });
}

/**
 * 把几张图拼成参考板，返回 PNG data URL。入参是每张图的 data URL，顺序就是
 * A、B、C 的顺序。没有画布或哪张图读不了就抛错。
 */
export async function renderReferenceBoardDataURL(sourceURLs: readonly string[]): Promise<string> {
  const layout = referenceBoardLayout(sourceURLs?.length ?? 0);
  if (!layout) throw new Error("参考板需要 2 到 9 张图");
  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    throw new Error("当前环境没有画布");
  }
  const images = await Promise.all(sourceURLs.map((url) => loadImageElement(url)));
  const canvas = document.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建参考板画布");
  context.fillStyle = CELL_BACKGROUND;
  context.fillRect(0, 0, canvas.width, canvas.height);

  layout.cells.forEach((cell, index) => {
    const image = images[index];
    const box = fitImageInCell(
      { width: image.naturalWidth || image.width, height: image.naturalHeight || image.height },
      cell,
    );
    context.drawImage(image, box.x, box.y, box.width, box.height);
    // 左上角的字母角标：深色圆角底 + 白字，大小随格子缩放。
    const badge = layout.badge;
    const rect = {
      x: cell.x + badge.inset,
      y: cell.y + badge.inset,
      width: badge.size,
      height: badge.size,
    };
    context.fillStyle = BADGE_BACKGROUND;
    roundedRectPath(context, rect, badge.radius);
    context.fill();
    context.fillStyle = BADGE_COLOR;
    context.font = `600 ${badge.font}px ${BADGE_FONT_STACK}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(cell.letter, rect.x + rect.width / 2, rect.y + rect.height / 2);
  });

  return canvas.toDataURL("image/png");
}
