// 用 anatomy 画分流阀的底座，写进 index.html 的 <!-- valve --> 标记之间。
// 会动的部分在 valve.mjs，页面逐帧重画。
import * as k from '../../.agents/skills/anatomy/kit/iso-kit.mjs';
import { scenes, snapshots } from './model.mjs';
import { cameraOf, level, writePage } from '../shared/plate.mjs';
import { painter } from './valve.mjs';

const width = 960, height = 356;
const BASE = { x: -157, y: -32, w: 314, d: 64, r: 9 };
// 视角和派子 Agent 那台天平相同
const P = k.fitProjection([...k.boxCorners(BASE, -8, 8), ...k.boxCorners({ x: -128, y: 0, w: 32, d: 9 }, 8, 112)], width, height, { pad: 6, azimuth: 87, elevation: 25 });
const { wrap } = level(P, width);
const line = (d, tone = 'lo') => k.lineSvg(d, { tone });
const dot = (x, y, z) => k.dotsSvg([k.iso([x, y, z], P)], { size: 0.5, tone: 'mid' });
const slab = (plan, z, h, style, bevel = 0.8) => k.solidSvg(k.slabOf(plan, z, h, P, 8, bevel), style);
const round = (x, y, r, z, h, style) => k.solidSvg(k.cylinder(x, y, r, z, h, P, 56, 0.4), style);
const byDepth = (points) => [...points].sort((a, b) => k.depthOf([...a, 0], P) - k.depthOf([...b, 0], P));

const strip = { x: -52, y: 20, w: 92, d: 6, r: 0.6 };
const ticks = k.topTicks(strip.x + 4, strip.x + strip.w - 4, 4, 5, strip.y + 0.8, 8.6, [2, 3.6], P);
const plate = { x: -129, y: 18, w: 34, d: 9, r: 1.4 };
const base = [
  `<path class="iso-halo" d="${k.haloOf(BASE, -8, 8, P)}"/>`,
  ...byDepth(k.corners(BASE, 14)).flatMap(([x, y]) => [round(x, y, 8, -8, 2.4, { tone: 'lo' }), round(x, y, 5.6, -5.6, 5.6, { tone: 'lo', inner: line(k.knurl(x, y, 5.6, -5.6, 0, 22, P)) })]),
  slab(BASE, 0, 8, { tone: 'mid', inner: line(k.sideSeam(BASE, 3, P)) }, 1.4),
  line(k.planOutline(k.insetPlan(BASE, 4), 8, P), 'faint'),
  ...k.corners(BASE, 9).map(([x, y]) => line(k.ring(x, y, 2, 8, P, 18)) + dot(x, y, 8)),
  slab(strip, 8, 0.6, { tone: 'lo', crease: 'none' }, 0), line(ticks.minor), line(ticks.major, 'mid'),
  slab(plate, 8, 0.8, { tone: 'lo' }, 0), line(k.planOutline(k.insetPlan(plate, 1.6), 8.8, P)),
].join('');

const now = snapshots[scenes.release.previous];
const svg = k.figureSvg({
  width, height,
  label: '一台分流阀。左边的拨杆是期望发布指针，右边滑板的位置是实例实际加载的快照，中间的插销把两边连起来。',
  body: wrap(`${base}<g id="machine">${painter(P).machine({ desired: now, loaded: now, pin: 0 }, snapshots)}</g>`),
});
writePage(new URL('index.html', import.meta.url), 'valve', `<div class="iso-stage" id="stage" data-camera='${cameraOf(P)}'>${svg}</div>`);
