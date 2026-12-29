// 用 anatomy 画天平不动的部分和两个托盘，写进 index.html 的 <!-- scale --> 标记之间。
// 会动的部分在 scale.mjs，页面逐帧重画。
import { readFileSync, writeFileSync } from 'node:fs';
import * as k from '../../.agents/skills/anatomy/kit/iso-kit.mjs';
import { ARM, painter, PAN } from './scale.mjs';

const width = 960, height = 372;
const BASE = { x: -78, y: -40, w: 156, d: 80, r: 10 };
// 左右各留到 2 倍臂长：两个托盘正好在画面的 1/4 和 3/4，对齐下面两张卡片。
const P = k.fitProjection([...k.boxCorners({ x: -ARM * 2, y: -10, w: ARM * 4, d: 20 }, 22, 120), ...k.boxCorners(BASE, -9, 8)], width, height, { pad: 0, azimuth: 87, elevation: 25 });
// 斜着看，水平的横梁在图上也是斜的，空盘就像已经歪了。整张图竖着错切，让 x 轴画成水平。
const [slideX, slideY] = k.axisVector(P, [1, 0, 0]);
const shear = slideY / slideX;
const dot = (x, y, z, size = 0.5) => k.dotsSvg([k.iso([x, y, z], P)], { size, tone: 'mid' });
const line = (d, tone = 'lo') => k.lineSvg(d, { tone });
const slab = (plan, z, h, style, bevel = 0.8) => k.solidSvg(k.slabOf(plan, z, h, P, 8, bevel), style);
const round = (x, y, r, z, h, style, bevel = 0.4) => k.solidSvg(k.cylinder(x, y, r, z, h, P, 56, bevel), style);
const byDepth = (points) => [...points].sort((a, b) => k.depthOf([...a, 0], P) - k.depthOf([...b, 0], P));

const strip = { x: -62, y: 25, w: 88, d: 7, r: 0.6 };
const ticks = k.topTicks(strip.x + 4, strip.x + strip.w - 4, 4, 5, strip.y + 0.8, 8.6, [2, 3.8], P);
const plate = { x: 34, y: 22, w: 30, d: 12, r: 1.4 };
const level = [54, -4];
const base = [
  `<path class="iso-halo" d="${k.haloOf(BASE, -9, 8, P)}"/>`,
  ...byDepth(k.corners(BASE, 14)).flatMap(([x, y]) => [round(x, y, 8, -9, 2.6, { tone: 'lo' }), round(x, y, 5.6, -6.4, 6.4, { tone: 'lo', inner: line(k.knurl(x, y, 5.6, -6.4, 0, 22, P)) })]),
  slab(BASE, 0, 8, { tone: 'mid', inner: line(k.sideSeam(BASE, 3, P)) }, 1.4),
  line(k.planOutline(k.insetPlan(BASE, 4.5), 8, P), 'faint'),
  ...k.corners(BASE, 10).map(([x, y]) => line(k.ring(x, y, 2.2, 8, P, 18)) + dot(x, y, 8)),
  slab({ x: -27, y: -18, w: 54, d: 36, r: 4 }, 8, 3, { tone: 'mid' }),
  ...k.corners({ x: -27, y: -18, w: 54, d: 36 }, 4).map(([x, y]) => dot(x, y, 11)),
  round(...level, 7, 8, 2.6, { tone: 'mid', inner: line(k.knurl(...level, 7, 8, 10.6, 26, P)) }),
  line(k.ring(...level, 5, 10.6, P)), line(k.ring(...level, 2, 10.6, P, 20), 'mid'), dot(...level, 10.6, 1.1),
  slab(strip, 8, 0.6, { tone: 'lo', crease: 'none' }, 0), line(ticks.minor), line(ticks.major, 'mid'),
  slab(plate, 8, 0.8, { tone: 'lo' }, 0), line(k.planOutline(k.insetPlan(plate, 1.6), 8.8, P)), dot(36.8, 28, 8.8, 0.4), dot(61.2, 28, 8.8, 0.4),
].join('');

const pan = (side) => {
  const x = side * ARM;
  return [
    round(x, 0, 9, PAN - 9, 3, { tone: 'mid' }), round(x, 0, 14, PAN - 6, 2.6, { tone: 'mid' }),
    round(x, 0, 39, PAN - 3.4, 3.4, { tone: 'hi', crease: 'lo' }, 0.9),
    line(k.ring(x, 0, 37, PAN, P, 64)), line(k.ring(x, 0, 34.5, PAN, P, 64), 'faint'),
  ].join('');
};
const { mechanism } = painter(P);
const svg = k.figureSvg({
  width, height,
  label: '一台架盘天平。左盘放一个 Agent 全包发出的请求，右盘放派子 Agent 发出的请求，哪边总 token 多，哪边就沉。',
  body: `<g transform="matrix(1 ${-shear.toFixed(5)} 0 1 0 ${(shear * width / 2).toFixed(2)})">${base}<g id="mechanism">${mechanism(0)}</g>${[-1, 1].map((side) => `<g class="pan" data-side="${side}">${pan(side)}<g class="stack"></g></g>`).join('')}</g>`,
});
const page = new URL('index.html', import.meta.url);
const html = readFileSync(page, 'utf8');
const put = (source, name, content) => {
  const pattern = new RegExp(`(<!-- ${name} -->)[\\s\\S]*(<!-- /${name} -->)`);
  if (!pattern.test(source)) throw new Error(`index.html 里没有 ${name} 标记`);
  return source.replace(pattern, (_, open, close) => open + content + close);
};
const camera = Object.fromEntries(Object.entries(P).map(([key, value]) => [key, Array.isArray(value) ? value.map((n) => +n.toFixed(3)) : +value.toFixed(5)]));
writeFileSync(page, put(put(html, 'iso-css', `<style>${k.ISO_CSS}</style>`), 'scale', `<div class="iso-stage" id="stage" data-camera='${JSON.stringify(camera)}'>${svg}</div>`));
console.log('wrote index.html');
