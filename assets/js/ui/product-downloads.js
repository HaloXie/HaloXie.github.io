---
layout: null
lang-exclusive: [zh-CN]
---
// npm downloads on product hub pages (_layouts/product.html): one series, inline SVG,
// crosshair + tooltip on pointer and arrow keys, and a table view. Colors come from CSS classes.
(() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const HEIGHT = 220;
  const PAD = { top: 16, right: 56, bottom: 28, left: 44 };

  const svgNode = (tag, attrs, parent) => {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    parent.append(node);
    return node;
  };

  // Plot from the first day with downloads: before that the package was not published.
  // Under 8 weeks of data each day is a point; from 8 weeks on, days sum into weeks.
  const series = (days) => {
    const start = days.findIndex((d) => d.downloads > 0);
    const live = start < 0 ? [] : days.slice(start);
    if (live.length < 56) return { daily: true, points: live.map((d) => ({ end: d.day, downloads: d.downloads })) };
    return { daily: false, points: weekly(live) };
  };

  // Seven-day buckets ending on the last reported day, so every plotted week is complete;
  // the leftover days at the start of the range are dropped.
  const weekly = (days) => {
    const weeks = [];
    for (let end = days.length; end - 7 >= 0; end -= 7) {
      const slice = days.slice(end - 7, end);
      weeks.unshift({ end: slice[6].day, downloads: slice.reduce((sum, d) => sum + d.downloads, 0) });
    }
    return weeks;
  };

  // Clean y ticks: 0 and up to four steps of 1/2/5 × 10^n covering the max.
  const ticks = (max) => {
    if (max <= 0) return [0, 1];
    const raw = max / 4;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw);
    const out = [];
    for (let v = 0; v < max + step; v += step) out.push(v);
    return out;
  };

  const render = (root, weeks, daily) => {
    const lang = root.dataset.lang;
    const number = new Intl.NumberFormat(lang);
    const date = new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const month = new Intl.DateTimeFormat(lang, { month: 'short', timeZone: 'UTC' });
    const pointLabel = (w) => (daily ? root.dataset.labelDay : root.dataset.labelWeek).replace('%s', date.format(new Date(`${w.end}T00:00:00Z`)));
    const plot = root.querySelector('.product-downloads__plot');
    const tooltip = root.querySelector('.product-downloads__tooltip');
    plot.querySelector('svg')?.remove();

    const width = plot.clientWidth;
    const yTicks = ticks(Math.max(...weeks.map((w) => w.downloads)));
    const yMax = yTicks.at(-1);
    const x = (i) => PAD.left + (i * (width - PAD.left - PAD.right)) / Math.max(weeks.length - 1, 1);
    const y = (v) => HEIGHT - PAD.bottom - (v * (HEIGHT - PAD.top - PAD.bottom)) / yMax;

    const svg = svgNode('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, width, height: HEIGHT, role: 'img', tabindex: 0,
      'aria-label': root.dataset.labelChart }, plot);
    plot.prepend(svg);
    for (const v of yTicks) {
      svgNode('line', { class: 'product-downloads__grid', x1: PAD.left, x2: width - PAD.right, y1: y(v), y2: y(v) }, svg);
      svgNode('text', { class: 'product-downloads__axis', x: PAD.left - 8, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, svg)
        .textContent = number.format(v);
    }
    // Weekly: one x label per month; daily: one per day. Either is skipped when it would crowd the previous one.
    let lastX = -Infinity;
    weeks.forEach((w, i) => {
      const d = new Date(`${w.end}T00:00:00Z`);
      if (!daily && i > 0 && d.getUTCMonth() === new Date(`${weeks[i - 1].end}T00:00:00Z`).getUTCMonth()) return;
      if (x(i) - lastX < (daily ? 64 : 44)) return;
      lastX = x(i);
      svgNode('text', { class: 'product-downloads__axis', x: x(i), y: HEIGHT - 8, 'text-anchor': 'middle' }, svg)
        .textContent = (daily ? date : month).format(d);
    });

    const crosshair = svgNode('line', { class: 'product-downloads__crosshair', y1: PAD.top, y2: HEIGHT - PAD.bottom, visibility: 'hidden' }, svg);
    svgNode('path', { class: 'product-downloads__line', d: weeks.map((w, i) => `${i ? 'L' : 'M'}${x(i)},${y(w.downloads)}`).join('') }, svg);
    const last = weeks.length - 1;
    svgNode('circle', { class: 'product-downloads__dot', cx: x(last), cy: y(weeks[last].downloads), r: 4 }, svg);
    svgNode('text', { class: 'product-downloads__end', x: x(last) + 8, y: y(weeks[last].downloads), 'dominant-baseline': 'middle' }, svg)
      .textContent = number.format(weeks[last].downloads);
    const focus = svgNode('circle', { class: 'product-downloads__dot', r: 4, visibility: 'hidden' }, svg);

    let active = last;
    const show = (i) => {
      active = Math.min(Math.max(i, 0), last);
      const w = weeks[active];
      crosshair.setAttribute('x1', x(active));
      crosshair.setAttribute('x2', x(active));
      focus.setAttribute('cx', x(active));
      focus.setAttribute('cy', y(w.downloads));
      crosshair.setAttribute('visibility', 'visible');
      focus.setAttribute('visibility', 'visible');
      const strong = document.createElement('strong');
      strong.textContent = number.format(w.downloads);
      tooltip.replaceChildren(strong, document.createTextNode(pointLabel(w)));
      tooltip.hidden = false;
      const left = Math.min(Math.max(x(active) - tooltip.offsetWidth / 2, 0), width - tooltip.offsetWidth);
      tooltip.style.left = `${left}px`;
    };
    const hide = () => {
      crosshair.setAttribute('visibility', 'hidden');
      focus.setAttribute('visibility', 'hidden');
      tooltip.hidden = true;
    };
    svg.addEventListener('pointermove', (event) => {
      const box = svg.getBoundingClientRect();
      const px = ((event.clientX - box.left) * width) / box.width;
      show(Math.round(((px - PAD.left) * last) / (width - PAD.left - PAD.right)));
    });
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('focus', () => show(active));
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (step === undefined) return;
      event.preventDefault();
      show(active + step);
    });
  };

  const table = (root, weeks) => {
    const lang = root.dataset.lang;
    const number = new Intl.NumberFormat(lang);
    const body = root.querySelector('.product-downloads__table tbody');
    body.replaceChildren(...weeks.map((w) => {
      const row = document.createElement('tr');
      for (const text of [w.end, number.format(w.downloads)]) {
        const cell = document.createElement('td');
        cell.textContent = text;
        row.append(cell);
      }
      return row;
    }));
  };

  const load = async (root) => {
    const status = root.querySelector('.product-downloads__status');
    try {
      const response = await fetch(`https://api.npmjs.org/downloads/range/last-year/${encodeURIComponent(root.dataset.npm)}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { daily, points } = series((await response.json()).downloads ?? []);
      if (points.length < 2) throw new Error('not enough data');
      status.hidden = true;
      root.querySelector('.product-downloads__body').hidden = false;
      root.closest('section').querySelector('.project-group__heading p').textContent =
        daily ? root.dataset.captionDaily : root.dataset.captionWeekly;
      root.querySelector('.product-downloads__table th').textContent = daily ? root.dataset.columnDay : root.dataset.columnWeek;
      table(root, points);
      render(root, points, daily);
      let frame = 0;
      new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => render(root, points, daily));
      }).observe(root.querySelector('.product-downloads__plot'));
    } catch (error) {
      console.warn(`npm downloads for ${root.dataset.npm} unavailable:`, error);
      status.querySelector('span').textContent = root.dataset.labelUnavailable;
      status.hidden = false;
    }
  };

  document.querySelectorAll('.product-downloads[data-npm]').forEach((root) => void load(root));
})();
