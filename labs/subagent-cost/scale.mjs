// 天平上会动的部分：横梁、指针、纸叠。build.mjs 用它画初始画面，页面用它逐帧重画，几何只有这一份。
// 世界坐标：x 沿横梁向右，y 朝读者，z 向上。投影公式和 anatomy 的 iso() 相同。
export const ARM = 96;          // 支点到托盘中心
export const PIVOT = 44;        // 上横梁的支点高度，下拉杆在 LINK
export const LINK = 24;
export const PAN = 60;          // 托盘面高度
const MAX_TILT = 15 * Math.PI / 180;
const STACK = 74;               // 重的那一叠有多高
const PAPER = { w: 50, d: 38 };

/** 倾角（弧度，右边沉为正）：两边差占重的那边的比例。 */
export const tiltOf = (left, right) => MAX_TILT * (right - left) / Math.max(left, right);

export function painter({ origin, scale, azimuth, elevation }) {
  const [a, e] = [azimuth, elevation].map((degrees) => degrees * Math.PI / 180);
  const k = scale * Math.sqrt(1.6);
  const view = [Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e)];
  const at = (x, y, z) => [origin[0] + (x * Math.sin(a) - y * Math.cos(a)) * k, origin[1] + ((x * Math.cos(a) + y * Math.sin(a)) * Math.sin(e) - z * Math.cos(e)) * k];
  const path = (points) => `M${points.map((point) => at(...point).map((value) => value.toFixed(1)).join(' ')).join('L')}Z`;
  const face = (shade, points) => `<path class="face" data-shade="${shade}" d="${path(points)}"/>`;

  /** xz 平面上的一圈点（从正面看顺时针），从 y0 拉到 y1。只画朝向读者的面，正面最后画。 */
  function prism(ring, y0, y1) {
    const sides = ring.map(([x, z], index) => {
      const [nextX, nextZ] = ring[(index + 1) % ring.length];
      const normal = [z - nextZ, nextX - x];
      const length = Math.hypot(...normal);
      if (length < 1e-6 || normal[0] * view[0] + normal[1] * view[2] <= 1e-6) return '';
      const shade = normal[1] / length > 0.6 ? 'top' : normal[0] / length > 0.6 ? 'side' : 'edge';
      return face(shade, [[x, y0, z], [nextX, y0, nextZ], [nextX, y1, nextZ], [x, y1, z]]);
    });
    return sides.join('') + face('front', ring.map(([x, z]) => [x, y1, z]));
  }
  const box = (x0, x1, y0, y1, z0, z1) => prism([[x0, z0], [x0, z1], [x1, z1], [x1, z0]], y0, y1);
  const line = (points, tone = 'lo') => `<path class="iso-line" data-tone="${tone}" d="${path(points).slice(0, -1)}"/>`;
  const circle = (x, z, radius, count = 28) => Array.from({ length: count }, (_, index) => {
    const angle = -index / count * Math.PI * 2;
    return [x + radius * Math.cos(angle), z + radius * Math.sin(angle)];
  });
  const disc = (x, z, radius, y0, y1) => prism(circle(x, z, radius), y0, y1);

  /** 从支点出发的一段，转过 tilt 之后在哪。 */
  const turn = (tilt, pivot) => ([x, z]) => [x * Math.cos(tilt) + z * Math.sin(tilt), pivot - x * Math.sin(tilt) + z * Math.cos(tilt)];

  function mechanism(tilt) {
    const beam = turn(tilt, PIVOT);
    const link = turn(tilt, LINK);
    const cheek = (y0, y1) => prism([[-17, 8], [-12, 54], [12, 54], [17, 8]], y0, y1);
    const yokes = (y0, y1) => [-ARM, ARM].map((x) => {
      const [px, pz] = beam([x, 0]);
      const lower = link([x, 0]);
      return box(px - 4, px + 4, y0, y1, lower[1] - 5, pz + 9) + (y1 > 0 ? disc(px, pz, 2.4, y1, y1 + 1.4) + disc(lower[0], lower[1], 2, y1, y1 + 1.2) : '');
    }).join('');
    // 刻度板：扇形，圆心就是支点
    const arc = (radius, from, to, steps = 18) => Array.from({ length: steps + 1 }, (_, index) => {
      const angle = from + (to - from) * index / steps;
      return [radius * Math.sin(angle), PIVOT + radius * Math.cos(angle)];
    });
    const wide = MAX_TILT * 1.35;
    const ticks = Array.from({ length: 11 }, (_, index) => {
      const angle = (index - 5) / 5 * MAX_TILT;
      return line([index % 5 ? 66 : 63, 71].map((radius) => { const [x, z] = arc(radius, angle, angle, 1)[0]; return [x, -2, z]; }), index === 5 ? 'hi' : 'mid');
    }).join('');
    const holes = [-66, -44, 44, 66].map((x) => {
      const ring = circle(0, 0, 2.6, 16).map(([dx, dz]) => beam([x + dx, dz]));
      return `<path class="hole" d="${path(ring.map(([px, pz]) => [px, 4, pz]))}"/>`;
    }).join('');
    return [
      cheek(-12, -7),
      yokes(-8, -4),
      prism([[-ARM - 5, -2], [-ARM - 5, 2], [ARM + 5, 2], [ARM + 5, -2]].map(link), -3, 3),
      prism([[-ARM - 6, -3], [-ARM - 6, 3], [-14, 7], [14, 7], [ARM + 6, 3], [ARM + 6, -3], [14, -6], [-14, -6]].map(beam), -4, 4),
      holes,
      yokes(4, 8),
      box(-5, 5, -5, -2, 54, PIVOT + 60),
      prism([...arc(74, -wide, wide), ...arc(58, wide, -wide)], -5, -2),
      line(arc(71, -MAX_TILT, MAX_TILT).map(([x, z]) => [x, -2, z]), 'mid'),
      ticks,
      `<g class="pointer">${prism([[-1.6, 6], [-0.5, 69], [0.5, 69], [1.6, 6]].map(beam), 0, 1.4)}</g>`,
      cheek(7, 12),
      line([[-13, 12, 14], [13, 12, 14]], 'faint'),
      disc(0, PIVOT, 7, 12, 14), disc(0, PIVOT, 4, 14, 17),
      disc(0, LINK, 3.4, 12, 14),
      ...[[-11, 12], [11, 12], [-8, 50], [8, 50]].map(([x, z]) => disc(x, z, 1.2, 12, 12.6)),
    ].join('');
  }

  /** 托盘连同上面的纸，随横梁平移多少（托盘始终水平）。 */
  function panShift(side, tilt) {
    const [x, z] = turn(tilt, PIVOT)([side * ARM, 0]);
    const [from, to] = [at(0, 0, 0), at(x - side * ARM, 0, z - PIVOT)];
    return [to[0] - from[0], to[1] - from[1]];
  }

  /** 一叠请求，从下往上按发出的顺序放。每份的厚度就是它的 token，下层是重发的，上层是第一次发的。 */
  function stack(side, requests, heaviest) {
    let z = PAN;
    return requests.map(({ who, input, resent }, index) => {
      const x = side * ARM + ((index * 7) % 5 - 2) * 0.35;
      const y = ((index * 3) % 5 - 2) * 0.35;
      return [['resent', resent], ['new', input - resent]].map(([kind, tokens]) => {
        if (!tokens) return '';
        const top = z + tokens / heaviest * STACK;
        const svg = `<g class="paper" data-who="${who}" data-kind="${kind}">${box(x - PAPER.w / 2, x + PAPER.w / 2, y - PAPER.d / 2, y + PAPER.d / 2, z, top)}</g>`;
        z = top;
        return svg;
      }).join('');
    }).join('');
  }
  return { mechanism, panShift, stack };
}
