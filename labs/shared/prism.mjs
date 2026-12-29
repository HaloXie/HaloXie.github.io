// 实物图里从正面看的棱柱、圆片和线。各实验的画图模块都从这里拿笔，页面和 build.mjs 用的是同一份。
// 世界坐标：x 向右，y 朝读者，z 向上。投影公式和 anatomy 的 iso() 相同；零件的颜色在 anatomy.css 的 .face。
export function pen({ origin, scale, azimuth, elevation }, project) {
  const [a, e] = [azimuth, elevation].map((degrees) => degrees * Math.PI / 180);
  const k = scale * Math.sqrt(1.6);
  const view = [Math.cos(a) * Math.cos(e), Math.sin(e)];
  const at = project ?? ((x, y, z) => [origin[0] + (x * Math.sin(a) - y * Math.cos(a)) * k, origin[1] + ((x * Math.cos(a) + y * Math.sin(a)) * Math.sin(e) - z * Math.cos(e)) * k]);
  const path = (points) => `M${points.map((point) => at(...point).map((value) => value.toFixed(1)).join(' ')).join('L')}Z`;
  const face = (shade, points, hole) => `<path class="face" data-shade="${shade}"${hole ? ' fill-rule="evenodd"' : ''} d="${path(points)}${hole ? path(hole) : ''}"/>`;

  /** xz 平面上的一圈点（从正面看顺时针），从 y0 拉到 y1。只画朝向读者的面，正面最后画；hole 是正面挖掉的一圈。 */
  function prism(ring, y0, y1, { front = 'front', hole } = {}) {
    const sides = ring.map(([x, z], index) => {
      const [nextX, nextZ] = ring[(index + 1) % ring.length];
      const normal = [z - nextZ, nextX - x];
      const length = Math.hypot(...normal);
      if (length < 1e-6 || normal[0] * view[0] + normal[1] * view[1] <= 1e-6) return '';
      const shade = normal[1] / length > 0.6 ? 'top' : normal[0] / length > 0.6 ? 'side' : 'edge';
      return face(shade, [[x, y0, z], [nextX, y0, nextZ], [nextX, y1, nextZ], [x, y1, z]]);
    });
    return sides.join('') + face(front, ring.map(([x, z]) => [x, y1, z]), hole?.map(([x, z]) => [x, y1, z]));
  }
  const box = (x0, x1, y0, y1, z0, z1, options) => (x1 - x0 < 0.05 ? '' : prism([[x0, z0], [x0, z1], [x1, z1], [x1, z0]], y0, y1, options));
  const line = (points, tone = 'lo') => `<path class="iso-line" data-tone="${tone}" d="${path(points).slice(0, -1)}"/>`;
  const circle = (x, z, radius, count = 28) => Array.from({ length: count }, (_, index) => {
    const angle = -index / count * Math.PI * 2;
    return [x + radius * Math.cos(angle), z + radius * Math.sin(angle)];
  });
  const disc = (x, z, radius, y0, y1, count) => prism(circle(x, z, radius, count), y0, y1);
  return { at, path, face, prism, box, line, circle, disc };
}
