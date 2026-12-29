// 各实验的 build.mjs 共用：把斜着的机器摆平，把画好的图写回 index.html。
import { readFileSync, writeFileSync } from 'node:fs';
import * as k from '../../.agents/skills/anatomy/kit/iso-kit.mjs';

/** 斜着看，水平的机身在图上也是斜的。整张图竖着错切，让 x 轴画成水平。 */
export function level(P, width) {
  const [slideX, slideY] = k.axisVector(P, [1, 0, 0]);
  const shear = slideY / slideX;
  return { shear, wrap: (body) => `<g transform="matrix(1 ${-shear.toFixed(5)} 0 1 0 ${(shear * width / 2).toFixed(2)})">${body}</g>` };
}

/** 页面逐帧重画时要用的投影参数，放在 #stage 的 data-camera 上。 */
export const cameraOf = (P) => JSON.stringify(Object.fromEntries(Object.entries(P).map(([key, value]) => [key, Array.isArray(value) ? value.map((n) => +n.toFixed(3)) : +value.toFixed(5)])));

/** 把 content 写进 index.html 的 <!-- name --> 标记之间，anatomy 的样式一起更新。 */
export function writePage(page, name, content) {
  let html = readFileSync(page, 'utf8');
  for (const [mark, body] of [['iso-css', `<style>${k.ISO_CSS}</style>`], [name, content]]) {
    const pattern = new RegExp(`(<!-- ${mark} -->)[\\s\\S]*(<!-- /${mark} -->)`);
    if (!pattern.test(html)) throw new Error(`index.html 里没有 ${mark} 标记`);
    html = html.replace(pattern, (_, open, close) => open + body + close);
  }
  writeFileSync(page, html);
  console.log('wrote index.html');
}
