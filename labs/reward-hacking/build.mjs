// 用 anatomy 画弹珠分拣机，写进 index.html 的 <!-- sorter --> 标记之间。改了这里或 sorter.mjs 就重跑。
import * as k from '../../.agents/skills/anatomy/kit/iso-kit.mjs';
import { level, writePage } from '../shared/plate.mjs';
import { pen } from '../shared/prism.mjs';
import { RULES, WAYS } from './model.mjs';
import { BIN, centerOf, CHUTE, FLOOR, HOPPER, marblesOf, marbleSvg, RADIUS, WALL } from './sorter.mjs';

const width = 960, height = 372;
const HALF = BIN * 2;                          // 四格的半宽
const TOP = 45;                                // 格子的高度
const BACK = -5, FRONT = 3;                    // 弹珠夹在这两面之间
const BASE = { x: -HALF - 7, y: -14, w: HALF * 2 + 14, d: 28, r: 7 };
const EDGE = HALF + 9;                         // 画面左右各到这里，style.css 的 #ways 按它对齐
const P = k.fitProjection([...k.boxCorners({ x: -EDGE, y: 0, w: EDGE * 2, d: 0 }, 0, 1)], width, height, { pad: 0, azimuth: 84, elevation: 20 });
P.origin = [width / 2, height - 31];
const { shear, wrap } = level(P, width);
// 弹珠的位置由页面另算，所以这台机器逐点摆平，只有底座整块错切。
const { at, path, face, prism, box, line, disc } = pen(P, (x, y, z) => { const [px, py] = k.iso([x, y, z], P); return [px, py - shear * (px - width / 2)]; });
const mirror = (points) => points.map(([x, z]) => [-x, z]).reverse();

// 从前往后看同一块玻璃后面的弹珠：它们的投影只剩平移和缩放，页面拿这四个数就能摆。
const [origin, right, up] = [[0, 0], [1, 0], [0, 1]].map(([x, z]) => at(x, (BACK + FRONT) / 2, z));
const view = Object.fromEntries(Object.entries({ x0: origin[0], y0: origin[1], kx: right[0] - origin[0], kz: origin[1] - up[1] }).map(([key, value]) => [key, +value.toFixed(3)]));

const NECK = 17;                               // 检查箱的半宽
const RIDGE = 53.5;                            // 斜顶接到检查箱的高度
const MOUTH = 40, RIM = HOPPER + 13;           // 料斗口
const shoulder = [[HALF + 4, TOP - 0.4], [HALF + 4, TOP + 2], [NECK, RIDGE + 2.4], [NECK, RIDGE]];
const inside = [[-HALF, FLOOR], [-HALF, TOP], [-NECK, RIDGE], [NECK, RIDGE], [HALF, TOP], [HALF, FLOOR]];
const funnel = [[-9, HOPPER], [-MOUTH, RIM], [MOUTH, RIM], [9, HOPPER]];
const slab = (plan, z, h, bevel) => k.solidSvg(k.slabOf(plan, z, h, P, 8, bevel), { tone: 'mid' });
const pegs = [[47.5, 4], [50.5, 2]].flatMap(([z, count]) => Array.from({ length: count * 2 + 1 }, (_, i) => [(i - count) * 15, z]));
const walls = [-2, -1, 0, 1, 2].map((i) => box(i * BIN - WALL / 2, i * BIN + WALL / 2, BACK, FRONT, FLOOR, TOP));
const heap = Array.from({ length: 4 }, (_, row) => {
  const size = 5 + row * 3;
  return Array.from({ length: size }, (_, i) => ({ bin: (i * 7 + row * 5) % 10 < 7 ? 0 : 1, spot: [(i - (size - 1) / 2) * RADIUS * 2, HOPPER + 3 + row * RADIUS * 1.3] }));
}).flat();

const back = [
  wrap([
  `<path class="iso-halo" d="${k.haloOf(BASE, -4, 7, P)}"/>`,
  ...k.corners(BASE, 9).map(([x, y]) => k.solidSvg(k.cylinder(x, y, 5, -4, 4, P, 32, 0.4), { tone: 'lo' })),
  slab(BASE, 0, FLOOR, 1.2), k.lineSvg(k.sideSeam(BASE, 2.4, P)), k.lineSvg(k.planOutline(k.insetPlan(BASE, 3), FLOOR, P), { tone: 'faint' }),
  ].join('')),
  prism(inside, BACK - 2, BACK, { front: 'well' }),
  prism(funnel, BACK - 2, BACK, { front: 'well' }),
  ...pegs.map(([x, z]) => disc(x, z, 0.9, BACK, FRONT - 1, 12)),
  ...walls,
  prism(mirror(shoulder), BACK, FRONT), prism(shoulder, BACK, FRONT),
].join('');

// 检查箱：正面四道槽，一条规则一道，勾上就从右边插进一块挡板。
const slots = RULES.map((_, i) => HOPPER - 4 - i * 5.3);
const box4 = [
  box(-NECK, NECK, BACK - 2, FRONT + 5, CHUTE - 2, HOPPER),
  ...slots.map((z) => face('slot', [[-NECK + 3, FRONT + 5, z - 0.9], [-NECK + 3, FRONT + 5, z + 0.9], [NECK, FRONT + 5, z + 0.9], [NECK, FRONT + 5, z - 0.9]])),
  ...[-1, 1].flatMap((side) => [CHUTE + 1.4, HOPPER - 1.6].map((z) => disc(side * (NECK - 1.6), z, 0.7, FRONT + 5, FRONT + 5.6, 12))),
].join('');
const gates = RULES.map(({ id, label }, i) => {
  const z = slots[i];
  const [x, y] = at(NECK + 19, FRONT + 9, z);
  return `<g class="gate" data-rule="${id}" data-on="${i === 0}">${box(-NECK + 3, NECK + 12, FRONT + 5, FRONT + 9, z - 0.8, z + 0.8)}${box(NECK + 12, NECK + 16, FRONT + 3, FRONT + 11, z - 2, z + 2)}<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" dominant-baseline="central">${label}</text></g>`;
}).join('');
const front = [
  // 玻璃：盖在弹珠前面，只有边和两道反光
  `<path class="glass" d="${path(inside.map(([x, z]) => [x, FRONT, z]))}"/>`,
  ...[0, 1, 2, 3].map((bin) => [[-22, -12], [-18, -8]].map(([low, high]) => line([[centerOf(bin) + low, FRONT, 30], [centerOf(bin) + high, FRONT, 42]], 'faint')).join('')),
  box(-HALF - 2, HALF + 2, FRONT, FRONT + 2, FLOOR, FLOOR + 1.6),
  ...[-1.94, -1, 0, 1, 1.94].map((i) => disc(i * BIN, TOP - 3, 1.1, FRONT, FRONT + 1, 14)),
  prism([[-9, HOPPER], [-MOUTH, RIM], [-MOUTH + 3, RIM], [-6, HOPPER]], BACK, FRONT + 1), prism([[6, HOPPER], [MOUTH - 3, RIM], [MOUTH, RIM], [9, HOPPER]], BACK, FRONT + 1),
  `<path class="glass" d="${path(funnel.map(([x, z]) => [x, FRONT + 1, z]))}"/>`,
  box4,
].join('');

const svg = k.figureSvg({
  width, height,
  label: '一台弹珠分拣机。弹珠从上面的料斗落下，经过插着评分规则挡板的检查箱，分进下面四个玻璃格子，一格是一种做法。',
  body: `${back}${heap.map((marble) => marbleSvg(marble, view)).join('')}<g id="marbles">${marblesOf(WAYS.map(({ start }) => start)).map((marble) => marbleSvg(marble, view)).join('')}</g>${front}${gates}`,
});
writePage(new URL('index.html', import.meta.url), 'sorter', `<div class="iso-stage" id="stage" data-view='${JSON.stringify(view)}'>${svg}</div>`);
