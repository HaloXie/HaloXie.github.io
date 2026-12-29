// 分流阀上会动的部分：拨杆、插销、滑板、水。build.mjs 用它画初始画面，页面用它逐帧重画，几何只有这一份。
// 世界坐标：x 向右，y 朝读者，z 向上。
import { pen } from '../shared/prism.mjs';

export const LEVER = -112;      // 拨杆支点的 x
export const COUPLING = -6;    // 插销在中间位置时的 x
export const TANK = 100;        // A、B 两根出水管的分界
const PIPE = 26;                // 一根出水管的宽度，也是滑板窗口的宽度
const PIVOT = 12;
const LOW = 48, MID = 54, HIGH = 60; // 下杆（连滑板）在 LOW–MID，上杆（连拨杆）在 MID–HIGH
const LEVEL = 85;               // 水箱水位
const LIFT = 9;                 // 插销拔起多高

/** B 占 b% 时，杆和滑板离中间位置多远。 */
export const shiftOf = (b) => (b / 100 - 0.5) * PIPE;
/** 滑板停在 b% 时，两根出水管各露出多宽的口子 [左, 右]。 */
export const openings = (b) => {
  const split = TANK + shiftOf(b);
  return { a: [split - PIPE / 2, TANK], b: [TANK, split + PIPE / 2] };
};

export function painter(camera) {
  const { at, path, face, prism, box, line, circle, disc } = pen(camera);
  const slot = (x0, x1, y, z0, z1) => `<path class="hole" d="${path([[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]])}"/>`;
  const text = (label, x, y, z) => { const [tx, ty] = at(x, y, z); return `<text class="mark" x="${tx.toFixed(1)}" y="${ty.toFixed(1)}">${label}</text>`; };
  const group = (name, body) => `<g class="${name}">${body}</g>`;

  /** 刻度板和拨杆。marks 是 { 快照名: B 的百分比 }，刻度位置由百分比算出。 */
  function lever(b, marks) {
    const reach = (LOW + HIGH) / 2 + 3 - PIVOT;
    const angleOf = (value) => Math.atan(shiftOf(value) / reach);
    const polar = (radius, angle) => [LEVER + radius * Math.sin(angle), PIVOT + radius * Math.cos(angle)];
    const arc = (radius, from, to) => Array.from({ length: 19 }, (_, index) => polar(radius, from + (to - from) * index / 18));
    const wide = angleOf(100) * 1.62;
    const angle = angleOf(b);
    // 沿拨杆的一段：[半径, 横向偏移]
    const along = ([radius, side]) => { const [x, z] = polar(radius, angle); return [x + side * Math.cos(angle), z - side * Math.sin(angle)]; };
    const [ringX, ringZ] = polar(70, angle);
    return {
      back: box(LEVER - 5, LEVER + 5, -10, -6, 8, 74) + prism([...arc(80, -wide, wide), ...arc(56, wide, -wide)], -1, 3)
        + line(arc(77.5, -wide * 0.94, wide * 0.94).map(([x, z]) => [x, 3, z]), 'faint')
        + Object.entries(marks).map(([name, value]) => text(name, ...((([x, z]) => [x, 3, z])(polar(67, angleOf(value)))))).join(''),
      front: box(LEVER - 13, LEVER + 13, -6, 10, 8, 11) + prism([[LEVER - 9, 11], [LEVER - 5, 19], [LEVER + 5, 19], [LEVER + 9, 11]], 1, 5)
        + group('lit', prism([[8, -2.6], [58, -1.8], [58, 1.8], [8, 2.6]].map(along), 6, 9)
          + prism(circle(ringX, ringZ, 11), 6, 9, { hole: circle(ringX, ringZ, 8.8) })
          + prism([[80.6, -1.4], [86, -3.4], [98, -3.4], [100, -2], [100, 2], [98, 3.4], [86, 3.4], [80.6, 1.4]].map(along), 5, 10))
        + disc(LEVER, PIVOT, 5.4, 9, 11) + disc(LEVER, PIVOT, 2.4, 11, 13)
        + disc(LEVER + shiftOf(b), (MID + HIGH) / 2, 2.6, 9, 10.5),
    };
  }

  /** 上杆跟着拨杆走，下杆跟着滑板走，插销落到底才把两根连在一起。pin：0 插到底，1 拔起。 */
  function rods(b, loaded, pin) {
    const upper = COUPLING + shiftOf(b);
    const lower = COUPLING + shiftOf(loaded);
    const foot = LOW + 0.6 + pin * LIFT;
    const guide = (x, z0, z1) => box(x - 4, x + 4, 4.4, 7, z0 - 4, z1 + 4) + disc(x, z0 - 2, 1, 7, 7.6) + disc(x, z1 + 2, 1, 7, 7.6);
    const stand = (x, top) => box(x - 7, x + 7, -7, 8, 8, 10.5) + box(x - 3, x + 3, -4, 5, 10.5, top);
    const zigzag = Array.from({ length: 9 }, (_, index) => [upper + (index % 2 ? 4 : -4), 5, HIGH + 3 + index / 8 * (foot + 18 - HIGH)]);
    return [
      stand(-58, MID - 4), stand(38, LOW - 4),
      box(lower - 16, TANK - PIPE + shiftOf(loaded), -4, 4, LOW, MID),
      slot(lower - 2.6, lower + 2.6, 4, LOW, MID),
      box(LEVER - 14 + shiftOf(b), upper + 16, -4, 4, MID, HIGH),
      slot(upper - 2.6, upper + 2.6, 4, MID, HIGH),
      box(upper - 8, upper + 8, -5, 5, HIGH, HIGH + 3),
      guide(-58, MID, HIGH), guide(38, LOW, MID),
      line(zigzag, 'mid'),
      group('lit', box(upper - 2, upper + 2, 4, 6, foot, foot + 21) + box(upper - 7, upper + 7, 1, 8, foot + 21, foot + 25)),
    ].join('');
  }

  /** 水箱、滑板、两根出水管。滑板的窗口露出多宽，水就流多宽。 */
  function valve(b) {
    const { a: openA, b: openB } = openings(b);
    const [left, right] = [TANK - PIPE, TANK + PIPE];
    const shift = shiftOf(b);
    const water = (x0, x1, y0, y1, z0, z1) => (x1 - x0 < 0.05 ? '' : group('water', box(x0, x1, y0, y1, z0, z1)));
    const pour = ([x0, x1]) => {
      const count = Math.round((x1 - x0) / 4.4);
      const streaks = Array.from({ length: count }, (_, index) => { const x = x0 + (index + 0.5) / count * (x1 - x0); return `<path class="streak" d="${path([[x, 6, 36], [x, 6, 14]]).slice(0, -1)}"/>`; });
      return water(x0, x1, -5, 6, 13, 37) + streaks.join('');
    };
    const pool = (x0, x1, wet) => `<path class="${wet ? 'pool' : 'hole'}" d="${path([[x0, -11, 15], [x1, -11, 15], [x1, 11, 15], [x0, 11, 15]])}"/>`;
    const pipe = (label, x0, x1) => box(x0 - 0.8, x1 + 0.8, -9, 12, 35, 37) + box(x0, x1, -8, 11, 37, LOW) + text(label, (x0 + x1) / 2, 11, 42.2);
    return [
      box(left - 7, right + 7, -18, -14, 8, 62),
      box(left - 6, right + 6, -14, 14, 8, 15),
      pool(left - 3, TANK - 1, openA[1] > openA[0]), pool(TANK + 1, right + 3, openB[1] > openB[0]),
      pour(openA), pour(openB),
      pipe('A', left, TANK - 0.9), pipe('B', TANK + 0.9, right),
      // 滑板：窗口左右两块，中间露出水
      water(left + PIPE / 2 + shift, TANK + PIPE / 2 + shift, -8, 11, LOW, MID),
      box(left - PIPE / 2 - 3 + shift, left + PIPE / 2 + shift, -8, 11, LOW, MID),
      box(TANK + PIPE / 2 + shift, right + PIPE / 2 + 3 + shift, -8, 11, LOW, MID),
      // 水箱：后壁、水、左右壁、前面的玻璃
      face('side', [[left, -12, MID], [left, -12, 93], [right, -12, 93], [right, -12, MID]]),
      water(TANK - 3, TANK + 3, -3, 3, LEVEL, 99),
      water(left, right, -12, 11, MID + 1, LEVEL),
      box(left - 3, left, -12, 12, MID, 93), box(right, right + 3, -12, 12, MID, 93),
      box(left - 3, right + 3, 11, 12, MID, MID + 2),
      `<path class="glass" d="${path([[left, 12, MID + 2], [left, 12, 93], [right, 12, 93], [right, 12, MID + 2]])}"/>`,
      ...[64, 74].map((z) => line([[left, 12, z], [left + 5, 12, z]], 'mid')),
      box(TANK - 9, TANK + 9, -8, 8, 93, 95.5), box(TANK - 5, TANK + 5, -5, 5, 95.5, 104), box(TANK - 8, TANK + 8, -8, 8, 104, 107),
    ].join('');
  }

  /** 整台机器。desired、loaded 都是 B 的百分比：前者决定拨杆和上杆，后者决定滑板和水。 */
  function machine({ desired, loaded, pin }, marks) {
    const { back, front } = lever(desired, marks);
    return back + valve(loaded) + rods(desired, loaded, pin) + front;
  }
  return { machine };
}
