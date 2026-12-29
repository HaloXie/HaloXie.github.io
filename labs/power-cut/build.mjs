// 用 anatomy 画两台记录仪不动的部分、写头和插头，写进 index.html 的 <!-- recorder --> 标记之间。
// 笔迹、纸带和各部件的位置在 recorder.mjs，页面逐帧重画。
import * as k from '../../.agents/skills/anatomy/kit/iso-kit.mjs';
import * as G from '../../.agents/skills/anatomy/kit/lathe.mjs';
import { cameraOf, level, writePage } from '../shared/plate.mjs';
import { BOARD, painter, PLUG, READY, scene, TAPE } from './recorder.mjs';

const width = 960, height = 276;
const LEFT = { x: -178, y: -60, w: 156, d: 120, r: 7 };
const RIGHT = { ...LEFT, x: 22 };
const FLOOR = -9;
// 左右两台的中心在 x=±100，画面宽 400：正好在 1/4 和 3/4，对齐下面两张卡片。
const P = k.fitProjection([[-200, 0, 0], [200, 0, 0], ...k.boxCorners({ x: -20, y: -60, w: 40, d: 120 }, FLOOR, 24)], width, height, { pad: 0, azimuth: 87, elevation: 48 });
const { wrap } = level(P, width);
const dot = (x, y, z, size = 0.6) => k.dotsSvg([k.iso([x, y, z], P)], { size, tone: 'mid' });
const line = (d, tone = 'lo') => k.lineSvg(d, { tone });
const box = (x, y, w, d, z, h, style = {}, r = 1, bevel = 0.4) => k.solidSvg(k.slabOf({ x, y, w, d, r }, z, h, P, 6, bevel), { tone: 'mid', ...style });
const round = (x, y, r, z, h, style = {}, bevel = 0.4) => k.solidSvg(k.cylinder(x, y, r, z, h, P, 40, bevel), { tone: 'mid', ...style });
/** 沿 x 轴躺着的圆柱。 */
const roller = (x, y, z, r, length, style = {}) => k.solidSvg(G.solidOf([[0, r], [length, r]], G.frameAlong([x, y, z], [1, 0, 0]), P), { tone: 'mid', ...style });
const byDepth = (points) => [...points].sort((a, b) => k.depthOf([...a, 0], P) - k.depthOf([...b, 0], P));
const screw = (x, y, z) => line(k.ring(x, y, 1.6, z, P, 16)) + dot(x, y, z);
const moving = (part, body) => `<g data-part="${part}">${body}</g>`;
const strokes = (part, name) => `<path class="${name}" data-part="${part}"/>`;

const chassis = (plan) => [
  `<path class="iso-halo" d="${k.haloOf(plan, FLOOR, 8, P)}"/>`,
  ...byDepth(k.corners(plan, 14)).map(([x, y]) => round(x, y, 7, FLOOR, 2.4, { tone: 'lo' }) + round(x, y, 5, FLOOR + 2.4, 6.6, { tone: 'lo' })),
  k.solidSvg(k.slabOf(plan, 0, 10, P, 8, 1.4), { tone: 'mid', inner: line(k.sideSeam(plan, 3, P)) }),
  line(k.planOutline(k.insetPlan(plan, 3.6), 10, P), 'faint'),
  ...k.corners(plan, 7).map(([x, y]) => screw(x, y, 10)),
].join('');
const lamp = (x, y) => round(x, y, 4, 10, 1.6) + round(x, y, 2.6, 11.6, 2, { className: 'lamp' }, 0.8);
const plate = (x, y) => {
  const plan = { x, y, w: 26, d: 8, r: 1.2 };
  return k.solidSvg(k.slabOf(plan, 10, 0.6, P, 4), { tone: 'lo' }) + line(k.planOutline(k.insetPlan(plan, 1.3), 10.6, P), 'faint');
};

/** 笔竖着立在正写的地方，夹在一根跨过横梁的短臂上。 */
const writer = (x, y, z) => round(x, y, 1.5, z, 13, { lit: true }, 0) + box(x - 3.4, y - 2.8, 6.8, 18, 21, 3, {}, 1.2) + round(x, y, 1.5, 24, 3, { lit: true });

// 左：石板。横梁骑在两条导轨上，梁下是通长的毛毡板擦，梁后伸出一支粉笔。
const slate = { x: -162, y: -50, w: 124, d: 88, r: 1.5 };
const rails = [-173, -32];
const gantryY = BOARD.y + 9.5; // 横梁挡在正写的这行前面，只会盖住还没写的几行
const left = [
  chassis(LEFT),
  box(slate.x - 4, slate.y - 4, slate.w + 8, slate.d + 8, 10, 4, { tone: 'hi' }, 3, 0.8),
  `<path class="slate" d="${k.planOutline(slate, BOARD.z, P)}"/>`,
  ...k.corners({ x: slate.x - 4, y: slate.y - 4, w: slate.w + 8, d: slate.d + 8 }, 2).map(([x, y]) => dot(x, y, 14)),
  ...rails.map((x) => box(x, -54, 5, 102, 10, 4) + dot(x + 2.5, -51, 14) + dot(x + 2.5, 45, 14)),
  strokes('dust', 'dust'), strokes('chalk', 'chalk'), strokes('chalk-torn', 'chalk torn'),
  moving('gantry', [
    box(-160, gantryY, 120, 6, 14, 3, { className: 'felt' }, 0.6, 0),
    ...rails.map((x) => box(x - 1.5, gantryY - 3, 8, 12, 14, 9, {}, 1.2) + dot(x + 2.5, gantryY + 3, 23)),
    box(-168, gantryY, 137, 6, 17, 4, { tone: 'hi' }, 0.8),
    moving('pen', [
      writer(BOARD.x, BOARD.y, BOARD.z),
      round(BOARD.x, gantryY + 3, 2.4, 24, 2, { tone: 'lo' }),
    ].join('')),
  ].join('')),
  box(-150, 45, 74, 7, 10, 2, { tone: 'lo' }), roller(-146, 48.5, 13.4, 1.4, 16, { tone: 'lo' }), roller(-126, 48.5, 13.4, 1.4, 9, { tone: 'lo' }),
  plate(-70, 45), lamp(-38, 48.5),
].join('');

// 右：纸带打字机。纸从前面的纸卷出来，经过打字头，往后走。
const axis = TAPE.z + 11;
const rollX = TAPE.x + 1, rollW = TAPE.w - 2;
const roll = G.frameAlong([rollX, TAPE.roll, axis], [1, 0, 0]);
const bed = { x: TAPE.x - 5, y: -54, w: TAPE.w + 10, d: 100, r: 2 };
const ticks = k.topTicks(bed.y + 6, 12, 3.8, 5, bed.x + 0.6, 12.6, [1.4, 2.8], P, 'y');
const bracket = (x) => box(x, TAPE.roll - 7, 4, 14, 10, 17, {}, 1.4) + roller(x - 1.4, TAPE.roll, axis, 3.4, 6.8, { tone: 'lo' });
const right = [
  chassis(RIGHT),
  box(bed.x, bed.y, bed.w, bed.d, 10, 2.6, { tone: 'mid' }, 2), line(ticks.minor), line(ticks.major, 'mid'),
  strokes('paper', 'paper'), strokes('holes', 'holes'), strokes('ink', 'ink'), strokes('ink-torn', 'ink torn'),
  ...[bed.x - 6, bed.x + bed.w - 3].map((x) => box(x, TAPE.y + 7.5, 9, 10, 10, 13, {}, 1.2) + dot(x + 4.5, TAPE.y + 12.5, 23)),
  box(bed.x - 2, TAPE.y + 9.5, bed.w + 4, 5.5, 17, 4, { tone: 'hi' }, 0.8),
  moving('head', [
    writer(TAPE.x + 8, TAPE.y, TAPE.z),
  ].join('')),
  bracket(bed.x - 2),
  k.solidSvg(G.solidOf([[0, 10.6], [rollW, 10.6]], roll, P), { tone: 'hi' }), ...[2, rollW - 2].map((s) => k.dotsSvg(G.dotsOf(roll, s, 10.6, 18, P), { size: 1.1, tone: 'lo' })),
  bracket(bed.x + bed.w - 2),
  lamp(171, -34),
].join('');

// 中：插座、插头和分线盒。插头是两台共用的。
const socket = { x: -16, y: PLUG.front - 32, w: 32, d: 32, r: 3 };
const { front } = PLUG;
const face = (x, z) => [x, front, z];
const hole = (x) => `<path class="hole" d="${k.pathOf([face(x - 1.6, 6), face(x + 1.6, 6), face(x + 1.6, 12), face(x - 1.6, 12)].map((point) => k.iso(point, P)), true)}"/>`;
const cable = (part, d = '') => `<path class="cable-edge"${part}${d && ` d="${d}"`}/><path class="cable"${part}${d && ` d="${d}"`}/>`;
const [, splitY, splitZ] = PLUG.splitter;
const { path } = painter(P);
const lead = (side) => path(Array.from({ length: 13 }, (_, index) => {
  const t = index / 12;
  return [side * (4 + 19 * t), splitY + 6 + 9 * Math.sin(t * Math.PI / 2) - 14 * t * t, splitZ];
}));
const middle = [
  `<path class="iso-halo" d="${k.haloOf(socket, FLOOR, 8, P)}"/>`,
  box(socket.x, socket.y, socket.w, socket.d, FLOOR, 29, {}, 3, 1.2),
  line(k.planOutline(k.insetPlan(socket, 3.4), 20, P), 'faint'), ...k.corners(socket, 6).map(([x, y]) => screw(x, y, 20)),
  box(socket.x + 10, socket.y + 10, 12, 12, 20, 1.6, { tone: 'lo' }, 1.4),
  hole(-4), hole(4),
  cable(' data-cable=""', lead(-1)), cable(' data-cable=""', lead(1)),
  strokes('prongs', 'prongs'),
  moving('plug', [
    box(-10, front, 20, 15, 3, 12, { lit: true }, 3, 0.8),
    line(k.planOutline({ x: -6, y: front + 4, w: 12, d: 7, r: 1.4 }, 15, P)),
    box(-3.4, front + 15, 6.8, 7, 5.6, 6.8, { lit: true }, 1.4),
  ].join('')),
  cable(' data-part="cable"'),
  box(-7, splitY - 2, 14, 11, FLOOR, 8, {}, 2, 0.6), dot(0, splitY + 3.5, -1),
].join('');

let body = [left, right, middle].join('');
for (const [part, value] of Object.entries(scene(painter(P), READY))) {
  const attribute = Array.isArray(value) ? `transform="translate(${value.map((n) => n.toFixed(2)).join(' ')})"` : `d="${value}"`;
  body = body.replaceAll(`data-part="${part}"`, `data-part="${part}" ${attribute}`);
}
const svg = k.figureSvg({
  width, height,
  label: '两台记录仪共用一个电源插头。左边是一块石板，每次存盘先把整块擦掉再重写；右边是一条纸带，每次存盘只在末尾接着打一行。',
  body: wrap(body),
});
writePage(new URL('index.html', import.meta.url), 'recorder', `<div class="iso-stage" id="stage" data-camera='${cameraOf(P)}'>${svg}</div>`);
