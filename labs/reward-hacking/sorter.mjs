// 弹珠分拣机上会动的部分：100 颗弹珠落在哪。build.mjs 用它摆开头那一批，页面用它摆练完以后的，尺寸只有这一份。
// 世界坐标：x 向右，z 向上，单位和机身相同；弹珠都在同一层玻璃后面，不需要 y。
export const MARBLES = 100;     // 一颗是一次尝试
export const RADIUS = 2.3;
export const BIN = 60;          // 一格的宽度
export const WALL = 2;          // 隔板厚
export const FLOOR = 7;         // 格子底面高度
export const CHUTE = 57;        // 检查箱的出口高度
export const HOPPER = 82;       // 料斗底

/** 第几格的中心。 */
export const centerOf = (bin) => (bin - 1.5) * BIN;

/** 占比换成弹珠颗数，合计总是 100（余数大的先补）。 */
export function countsOf(shares) {
  const exact = shares.map((share) => share * MARBLES);
  const counts = exact.map(Math.floor);
  const order = shares.map((_, i) => i).sort((a, b) => (exact[b] - counts[b]) - (exact[a] - counts[a]));
  const missing = MARBLES - counts.reduce((sum, count) => sum + count, 0);
  for (const i of order.slice(0, missing)) counts[i] += 1;
  return counts;
}

/** 一格里 count 颗弹珠的位置：上下两层错开半颗，最上面没满的一层从中间摆起。 */
export function pileOf(bin, count) {
  const perRow = Math.floor((BIN - WALL) / (RADIUS * 2));
  const pile = [];
  for (let row = 0; pile.length < count; row += 1) {
    const size = perRow - (row % 2);
    const columns = Array.from({ length: size }, (_, i) => i - (size - 1) / 2).sort((a, b) => Math.abs(a) - Math.abs(b));
    for (const column of columns.slice(0, count - pile.length)) {
      pile.push([centerOf(bin) + column * RADIUS * 2, FLOOR + RADIUS + row * RADIUS * Math.sqrt(3)]);
    }
  }
  return pile;
}

/** 四格的弹珠，按落下的先后排：每格都从底层往上填，四格同时填满。 */
export const marblesOf = (shares) => countsOf(shares)
  .flatMap((count, bin) => pileOf(bin, count).map((spot, i) => ({ bin, spot, turn: i / count })))
  .sort((a, b) => a.turn - b.turn);

/** view 是 build.mjs 写在页面上的投影：世界坐标 → 画面坐标。 */
export const project = ({ x0, y0, kx, kz }) => ([x, z]) => [x0 + x * kx, y0 - z * kz];
export const marbleSvg = ({ bin, spot }, view) => {
  const [x, y] = project(view)(spot).map((value) => value.toFixed(1));
  return `<circle class="marble" data-way="${bin ? 'cheat' : 'honest'}" cx="${x}" cy="${y}" r="${(RADIUS * view.kx).toFixed(1)}"/>`;
};
