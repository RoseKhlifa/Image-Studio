import assert from "node:assert/strict";
import test from "node:test";

const board = await import("../src/lib/referenceBoard.ts");

test("the grid shape follows how many images there are", () => {
  assert.deepEqual(board.referenceBoardGrid(2), { columns: 2, rows: 1 });
  assert.deepEqual(board.referenceBoardGrid(3), { columns: 3, rows: 1 });
  assert.deepEqual(board.referenceBoardGrid(4), { columns: 2, rows: 2 });
  assert.deepEqual(board.referenceBoardGrid(5), { columns: 3, rows: 2 });
  assert.deepEqual(board.referenceBoardGrid(6), { columns: 3, rows: 2 });
  assert.deepEqual(board.referenceBoardGrid(7), { columns: 3, rows: 3 });
  assert.deepEqual(board.referenceBoardGrid(9), { columns: 3, rows: 3 });
  // 一张不用拼，超过 9 张不拼。
  assert.equal(board.referenceBoardGrid(1), null);
  assert.equal(board.referenceBoardGrid(10), null);
  assert.equal(board.referenceBoardGrid(0), null);
});

test("cells are equal squares and the board stays within the size cap", () => {
  for (let count = 2; count <= 9; count++) {
    const layout = board.referenceBoardLayout(count);
    assert.ok(layout, `count ${count}`);
    // 每格等大，而且是正方形。
    assert.equal(layout.cellWidth, layout.cellHeight);
    assert.equal(layout.cells.length, count);
    for (const cell of layout.cells) {
      assert.equal(cell.width, layout.cellWidth);
      assert.equal(cell.height, layout.cellHeight);
    }
    // 最长边不超过 2048。
    assert.ok(
      Math.max(layout.width, layout.height) <= board.REFERENCE_BOARD_MAX_SIDE,
      `count ${count}: ${layout.width}x${layout.height}`,
    );
  }
  // 两张左右并排：2048×1024。
  const pair = board.referenceBoardLayout(2);
  assert.deepEqual([pair.width, pair.height], [2048, 1024]);
  // 2×2 是正方形。
  const quad = board.referenceBoardLayout(4);
  assert.deepEqual([quad.width, quad.height], [2048, 2048]);
  assert.equal(board.referenceBoardLayout(1), null);
});

test("cells are laid out left to right, top to bottom, lettered A onwards", () => {
  const layout = board.referenceBoardLayout(5);
  assert.deepEqual(layout.cells.map((cell) => cell.letter), ["A", "B", "C", "D", "E"]);
  const cell = layout.cellWidth;
  // 前三张在第一行，第四张换行。
  assert.deepEqual(
    layout.cells.map((item) => [item.x / cell, item.y / cell]),
    [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]],
  );
  assert.equal(board.referenceBoardLetter(0), "A");
  assert.equal(board.referenceBoardLetter(8), "I");
  assert.equal(board.referenceBoardLetter(9), "");
});

test("images are scaled to fit and centred, never stretched or cropped", () => {
  const cell = { x: 100, y: 200, width: 400, height: 400 };
  // 正方形图铺满整格。
  assert.deepEqual(board.fitImageInCell({ width: 800, height: 800 }, cell), { x: 100, y: 200, width: 400, height: 400 });
  // 横图：左右占满，上下居中留边，比例不变。
  const wide = board.fitImageInCell({ width: 800, height: 400 }, cell);
  assert.deepEqual(wide, { x: 100, y: 300, width: 400, height: 200 });
  assert.equal(wide.width / wide.height, 2);
  // 竖图：上下占满，左右居中留边。
  const tall = board.fitImageInCell({ width: 400, height: 800 }, cell);
  assert.deepEqual(tall, { x: 200, y: 200, width: 200, height: 400 });
  // 小图也放大到格子里，不会留一小块。
  assert.deepEqual(board.fitImageInCell({ width: 100, height: 100 }, cell), { x: 100, y: 200, width: 400, height: 400 });
  // 尺寸读不出来时不除零。
  const broken = board.fitImageInCell({ width: 0, height: 0 }, cell);
  assert.ok(broken.width > 0 && broken.height > 0);
});

test("the badge scales with the cell and stays legible", () => {
  const two = board.referenceBoardLayout(2);
  const nine = board.referenceBoardLayout(9);
  // 格子越小角标越小，但不会小到看不见。
  assert.ok(nine.badge.size < two.badge.size);
  assert.ok(nine.badge.size >= 18);
  for (const layout of [two, nine]) {
    // 字比底小，角标不会超出格子。
    assert.ok(layout.badge.font < layout.badge.size);
    assert.ok(layout.badge.size + layout.badge.inset * 2 < layout.cellWidth);
  }
});

test("the board is named after the letters it carries", () => {
  assert.equal(board.referenceBoardName(2), "参考板-A-B.png");
  assert.equal(board.referenceBoardName(9), "参考板-A-I.png");
});

test("the confirm box says what happens to the original images", () => {
  const message = board.referenceBoardConfirmMessage(3);
  assert.match(message, /3 张图/);
  assert.match(message, /A 到 C/);
  // 两件要交代的事：输入框只留参考板，原来的图文件不动。
  assert.match(message, /只留这一张参考板/);
  assert.match(message, /原来的图文件不动/);
});

test("rendering refuses a count it cannot lay out", async () => {
  await assert.rejects(() => board.renderReferenceBoardDataURL(["data:image/png;base64,AAAA"]), /2 到 9 张/);
  await assert.rejects(() => board.renderReferenceBoardDataURL([]), /2 到 9 张/);
});
