// 用 anatomy 画传送带、托板和检查闸门，写进 index.html 的 <!-- conveyor --> 标记之间。
// 每个插槽的三种样子都先画好，页面只切换显示、平移托板和闸板，不在浏览器里算几何。
import * as k from '../../.agents/skills/anatomy/kit/iso-kit.mjs';
import * as G from '../../.agents/skills/anatomy/kit/lathe.mjs';
import { writePage } from '../shared/plate.mjs';
import { BLADE, BOARD, SPARES } from './scene.mjs';

const width = 960, height = 372;
const BASE = { x: -186, y: -46, w: 372, d: 92, r: 9 };
const BELT = { half: 34, top: 30, bottom: 17, end: 204 };
const P = k.fitProjection([...k.boxCorners({ x: -212, y: -46, w: 424, d: 94 }, -17, 34), [0, 0, 134]], width, height, { pad: 4, azimuth: 73, elevation: 33 });

const n = (value) => value.toFixed(1);
const at = (x, y, z) => k.iso([x, y, z], P);
const d = (points) => `M${points.map((point) => at(...point).map(n).join(' ')).join('L')}Z`;
const dot = (x, y, z, size = 0.5) => k.dotsSvg([at(x, y, z)], { size, tone: 'mid' });
const line = (path, tone = 'lo') => k.lineSvg(path, { tone });
const seg = (a, b, tone = 'lo') => line(k.segment(a, b, P), tone);
const slab = (plan, z, h, style = { tone: 'mid' }, bevel = 0.6) => k.solidSvg(k.slabOf(plan, z, h, P, 6, bevel), style);
const round = (x, y, r, z, h, style = { tone: 'mid' }, bevel = 0.4) => k.solidSvg(k.cylinder(x, y, r, z, h, P, 40, bevel), style);
/** 朝读者（+y）的圆件：轴头、螺栓、电机。 */
const boss = (x, z, r, y0, y1, style = { tone: 'mid' }) => k.solidSvg(G.disc(0, y1 - y0, r, G.frameAlong([x, y0, z], [0, 1, 0]), P), style);
const each = (list, draw) => list.map(draw).join('');

// 底座、支脚、横撑
const feet = [-168, -56, 56, 168];
const base = [
  `<path class="iso-halo" d="${k.haloOf(BASE, -17, 12, P)}"/>`,
  each([-34, 34].flatMap((y) => feet.map((x) => [x, y])), ([x, y]) => round(x, y, 7, -17, 5, { tone: 'lo' })),
  slab(BASE, -12, 7, { tone: 'mid', inner: line(k.sideSeam(BASE, -9, P, 6)) }, 1.2),
  line(k.planOutline(k.insetPlan(BASE, 4), -5, P), 'faint'),
  each(k.corners(BASE, 9), ([x, y]) => line(k.ring(x, y, 2.2, -5, P, 18)) + dot(x, y, -5)),
].join('');
const leg = (x, y) => slab({ x: x - 9, y: y - 5, w: 18, d: 10, r: 1.4 }, -5, 2.4, { tone: 'lo' }, 0) + slab({ x: x - 5, y: y - 3.5, w: 10, d: 7, r: 1 }, -2.6, 20, { tone: 'mid' }) + dot(x - 7, y + 3, -2.6) + dot(x + 7, y + 3, -2.6);
const legs = (y) => each([-150, 0, 150], (x) => leg(x, y));

// 皮带是绕过两个滚筒的一圈：侧面看是跑道形，沿 y 拉出宽度
const radius = (BELT.top - BELT.bottom) / 2, middle = BELT.bottom + radius;
const loop = [1, -1].flatMap((side) => Array.from({ length: 13 }, (_, index) => {
  const angle = side * (Math.PI / 2 - index / 12 * Math.PI);
  return [middle + radius * Math.sin(angle), side * (BELT.end - radius) + side * radius * Math.cos(angle)];
}));
const beltFrame = G.frameOf([0, -BELT.half, 0], [0, 1, 0], [0, 0, 1], [1, 0, 0]);
const PITCH = 12;
const top = [[-BELT.end + radius, -BELT.half], [BELT.end - radius, -BELT.half], [BELT.end - radius, BELT.half], [-BELT.end + radius, BELT.half]];
const belt = [
  k.solidSvg(G.prismOf(beltFrame, loop, 0, BELT.half * 2, P), { tone: 'mid', className: 'belt' }),
  each([2, 4, 6, 8, 10], (z) => { const x = BELT.end - radius + Math.sqrt(radius ** 2 - (BELT.bottom + z + 1 - middle) ** 2); return seg([x, -BELT.half, BELT.bottom + z + 1], [x, BELT.half, BELT.bottom + z + 1], 'faint'); }),
  `<g clip-path="url(#belt-top)"><g id="cleats">${each(Array.from({ length: 2 * Math.ceil(BELT.end / PITCH) + 2 }, (_, index) => -BELT.end - PITCH + index * PITCH), (x) => seg([x, -BELT.half, BELT.top], [x, BELT.half, BELT.top], 'faint'))}</g></g>`,
].join('');

// 两根边梁，朝读者那根有螺栓、刻度、电机
const rail = (y) => ({ x: -196, y, w: 392, d: 8, r: 1.6 });
const backRail = slab(rail(-43), 16, 17, { tone: 'mid' });
const front = rail(35);
const ticks = k.sideTicks(-186, 186, 6, 5, 43, 32.4, [2, 4], P);
const frontRail = [
  slab(front, 16, 17, { tone: 'mid', inner: line(k.sideSeam(front, 19, P, 6), 'faint') }),
  line(ticks.minor, 'faint'), line(ticks.major),
  each([-196 + 9, 196 - 9], (x) => boss(x, middle, 5, 43, 45) + boss(x, middle, 2.4, 45, 47)),
  each([-150, -100, -50, 0, 50, 100], (x) => boss(x, 23.5, 1.7, 43, 44, { tone: 'lo' })),
  // 电机：齿轮箱、机身、散热筋、接线盒
  slab({ x: 134, y: 43, w: 30, d: 7, r: 1.6 }, 9, 23, { tone: 'mid' }),
  boss(149, 20.5, 9.5, 50, 53), boss(149, 20.5, 8.4, 53, 66),
  each([55, 57.5, 60, 62.5], (y) => line(k.sideRing([149, y, 20.5], 8.4, 'y', P), 'faint')),
  boss(149, 20.5, 5, 66, 67.4, { tone: 'lo' }), boss(149, 20.5, 1.6, 67.4, 69),
].join('');

// 闸门：两根立柱、横梁、提杆，闸板在立柱的槽里上下走
const post = (y) => {
  const foot = { x: -14, y, w: 28, d: 8, r: 1.2 };
  return slab(foot, 33, 2.4, { tone: 'lo' }, 0) + each([-11, 11], (x) => round(x, y + 4, 1.7, 35.4, 1.4, { tone: 'lo' }, 0))
    + slab({ x: -7, y, w: 14, d: 8, r: 1 }, 35.4, 55.6);
};
const beam = { x: -9, y: -46, w: 18, d: 92, r: 2 };
const sideOf = (x, y0, y1, z0, z1) => d([[x, y0, z0], [x, y1, z0], [x, y1, z1], [x, y0, z1]]);
const BLADE_H = 36;
const bladePlan = { x: -2, y: -35, w: 4, d: 70, r: 0.3 };
const blade = [
  k.solidSvg(k.cylinder(0, 0, 2.2, BLADE_H, 24, P, 20), { tone: 'mid' }),
  slab(bladePlan, 0, BLADE_H, { tone: 'hi' }, 0),
  `<g class="stripes">${each([-30, -16, -2, 12], (y) => `<path d="${d([[2, y, 5], [2, y + 7, 5], [2, y + 17, 15], [2, y + 10, 15]])}"/>`)}</g>`,
  `<path class="iso-line" data-tone="lo" d="${sideOf(2, -32, 32, 4, 16)}"/>`,
  `<path class="iso-line" data-tone="lo" d="${sideOf(2, -32, 32, 18, 33)}"/>`,
  each([[-29, 21], [29, 21], [-29, 30], [29, 30]], ([y, z]) => dot(2, y, z)),
  slab({ x: 2, y: -9, w: 3, d: 18, r: 0.8 }, 23, 6, { tone: 'mid' }),
].join('');
const rod = k.solidSvg(k.cylinder(0, 0, 2.2, BLADE_H, 40, P, 20), { tone: 'mid' }) + round(0, 0, 4.4, BLADE_H + 40, 4, { tone: 'mid' });
const [, collarY] = at(0, 0, 103);
const head = [
  slab(beam, 91, 9, { tone: 'mid', inner: line(k.sideSeam(beam, 93.4, P, 6), 'faint') }),
  each(k.corners(beam, 5), ([x, y]) => line(k.ring(x, y, 1.8, 100, P, 16)) + dot(x, y, 100)),
  round(0, 0, 6.4, 100, 3, { tone: 'mid', inner: line(k.knurl(0, 0, 6.4, 100, 103, 22, P)) }),
  `<g clip-path="url(#above-collar)"><g class="blade">${rod}</g></g>`,
  slab({ x: 4, y: 24, w: 13, d: 16, r: 1.6 }, 83, 18, { tone: 'mid' }),
  k.solidSvg(G.disc(0, 2.6, 4.6, G.frameAlong([17, 32, 92], [1, 0, 0]), P), { tone: 'mid', className: 'lamp' }),
].join('');

// 托板：两行“正文”，两个插槽。插槽是凹进去的孔，零件插好后只露出一截，所以从板面往上画
const PLATE = { x: -52, y: -30, w: 104, d: 60, r: 5 };
const Z = BELT.top, FACE = Z + 8;
const spin = (cx, cy, w, h, degrees) => {
  const angle = degrees * Math.PI / 180;
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => [cx + (x * Math.cos(angle) - y * Math.sin(angle)) / 2, cy + (x * Math.sin(angle) + y * Math.cos(angle)) / 2]);
};
const piece = (ring, z, h, inner = '') => k.solidSvg(k.extrude(ring, z, h, P, { bevel: 0.5 }), { tone: 'hi', className: 'piece', inner });
const mark = (cx, cy, z, w) => each([-3, 3], (y) => seg([cx - w, cy + y, z], [cx + w, cy + y, z], 'mid'));
const SLOTS = [
  { ring: k.circleRing(-27, -11, 11, 40), seated: k.circleRing(-27, -11, 10.2, 40), centre: [-27, -11], wrong: spin(-27, -11, 23, 19, 24), size: 4 },
  { ring: k.ringOf({ x: -4, y: -21, w: 46, d: 20, r: 3 }, 6), seated: k.ringOf({ x: -3.2, y: -20.2, w: 44.4, d: 18.4, r: 2.6 }, 6), centre: [19, -11], wrong: spin(19, -10, 46, 20, 17), size: 15 },
];
const flat = (ring, z) => d(ring.map(([x, y]) => [x, y, z]));
const slot = ({ ring, seated, centre, wrong, size }, index) => [
  `<g class="slot" data-state="empty">`,
  `<path class="well" d="${flat(ring, FACE)}"/><g clip-path="url(#slot-${index})"><path class="floor" d="${flat(ring, Z + 1)}"/></g><path class="rim" d="${flat(ring, FACE)}"/>`,
  `<g class="seated">${piece(seated, FACE, 4)}${mark(...centre, FACE + 4, size)}</g>`,
  `<g class="wrong">${piece(wrong, FACE, 8)}</g>`,
  `</g>`,
].join('');
const words = [[-46, -41, -11], [-13, -7, -11], [-46, -14, 9], [-10, 22, 9], [26, 44, 9], [-46, -30, 17], [-26, 10, 17], [14, 32, 17]];
const board = [
  slab(PLATE, Z, 8, { tone: 'hi', inner: line(k.sideSeam(PLATE, Z + 2.4, P, 6)) }, 1),
  line(k.planOutline(k.insetPlan(PLATE, 3), FACE, P), 'faint'),
  each(words, ([x0, x1, y]) => seg([x0, y, FACE], [x1, y, FACE], 'mid')),
  each(k.corners(PLATE, 6), ([x, y]) => dot(x, y, FACE, 0.7)),
  each(SLOTS, slot),
  each(Array.from({ length: SPARES }, (_, index) => index), (index) => `<g class="spare">${piece(spin(-30 + index * 29, 14, 22, 14, [12, -14, 20][index]), FACE, 7)}</g>`),
].join('');

const moved = ([x, y]) => `translate(${n(x)} ${n(y)})`;
const [alongX, alongY] = k.axisVector(P, [1, 0, 0]), [, up] = k.axisVector(P, [0, 0, 1]);
const svg = k.figureSvg({
  width, height,
  label: '一台传送带，中间立着一道检查闸门。托板是模板，上面有年级和题目两个插槽。检查放行，托板就走到右边，发给模型；有错误，闸板就落下。',
  body: [
    `<defs><clipPath id="belt-top"><path d="${d(top.map(([x, y]) => [x, y, BELT.top]))}"/></clipPath><clipPath id="above-collar"><path d="M0 -200H${width}V${n(collarY)}H0Z"/></clipPath>${each(SLOTS, ({ ring }, index) => `<clipPath id="slot-${index}"><path d="${flat(ring, FACE)}"/></clipPath>`)}</defs>`,
    base, legs(-39), backRail, belt, post(-43),
    `<g id="board" transform="${moved([alongX * BOARD.start, alongY * BOARD.start])}">${board}</g>`,
    `<g class="blade" transform="${moved([0, up * BLADE.wait])}">${blade}</g>`,
    legs(39), frontRail, post(35), head,
  ].join('').replace('<g class="blade"><g', `<g class="blade" transform="${moved([0, up * BLADE.wait])}"><g`),
});
const vectors = JSON.stringify({ along: [alongX, alongY].map((value) => +value.toFixed(4)), up: +up.toFixed(4), pitch: PITCH });
writePage(new URL('index.html', import.meta.url), 'conveyor', `<div class="iso-stage" id="stage" data-gate="wait" data-vectors='${vectors}'>${svg}</div>`);
