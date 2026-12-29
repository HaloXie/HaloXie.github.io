import { disk, END, EVENTS, recoverAppend, recoverOverwrite, spent, UNIT, WRITE_FROM } from './model.mjs';
import { painter, READY, scene } from './recorder.mjs';

const $ = (selector) => document.querySelector(selector);
const time = $('#time');
time.max = String(END);
time.value = String(5 * UNIT + 82); // 第 6 步写到一半，正是题目问的那一刻
$('#segments').replaceChildren(...EVENTS.map(({ label }) => {
  const segment = document.createElement('span');
  segment.textContent = label;
  segment.style.setProperty('--write', `${WRITE_FROM}%`);
  return segment;
}));

/** 文件内容；断在半截的那一段单独标出来。 */
function show(pre, whole, torn) {
  const rest = document.createElement('mark');
  rest.textContent = torn;
  pre.replaceChildren(whole, ...(torn ? [rest] : []));
  if (!whole && !torn) pre.textContent = '（空文件）';
  pre.scrollTop = pre.scrollHeight;
}
function verdict(id, steps, reached, detail) {
  const box = $(`#${id} .verdict`);
  const lost = spent(reached) - spent(steps);
  box.dataset.ok = String(steps === reached);
  const strong = document.createElement('strong');
  strong.textContent = `救回 ${steps} 步`;
  $(id === 'overwrite' ? '#left strong' : '#right strong').textContent = `救回 ${steps} 步`;
  box.replaceChildren(strong, `，${detail}${lost > 0 ? `，${lost.toLocaleString('zh-CN')} token 要重花` : ''}`);
}

const stage = $('#stage');
const paint = painter(JSON.parse(stage.dataset.camera));
const parts = new Map();
for (const node of stage.querySelectorAll('[data-part]')) parts.set(node.dataset.part, [...(parts.get(node.dataset.part) ?? []), node]);
function draw(moment) {
  stage.dataset.powered = String(moment.pull === 0);
  for (const [part, value] of Object.entries(scene(paint, moment))) {
    for (const node of parts.get(part)) {
      if (Array.isArray(value)) node.setAttribute('transform', `translate(${value.map((n) => n.toFixed(2)).join(' ')})`);
      else node.setAttribute('d', value);
    }
  }
}
draw(READY);

/** 猜完放一遍：擦板，写到一半，插头脱开。拖动滑杆就停下，直接画那一刻。 */
let film = 0;
function play(end) {
  const begin = performance.now();
  const wipe = 600, write = 1300, pull = 350;
  const start = READY.time + 1;
  const frame = (now) => {
    const spent = Math.max(0, now - begin);
    const part = (from, length) => Math.min(1, Math.max(0, (spent - from) / length));
    draw({ time: start + (end - start) * part(wipe, write), wiped: part(0, wipe), pull: part(wipe + write, pull) });
    film = spent < wipe + write + pull ? requestAnimationFrame(frame) : 0;
  };
  film = requestAnimationFrame(frame);
}

let guessed;
function render() {
  const now = Number(time.value);
  const { step, writing, overwrite, append } = disk(now);
  cancelAnimationFrame(film);
  draw({ time: now, pull: now === END ? 0 : 1 }); // 滑杆停在哪，插头就在那一刻脱开；全做完就一直插着
  $('#cut').style.left = `${(now / END) * 100}%`;
  $('#moment').textContent = now === END ? '7 步都做完了，没有断电。'
    : writing ? `断电时刻：第 ${step + 1} 步“${EVENTS[step].label}”正在写盘。` : `断电时刻：第 ${step + 1} 步“${EVENTS[step].label}”还在等模型，没有写盘。`;
  time.setAttribute('aria-valuetext', $('#moment').textContent);

  const whole = recoverOverwrite(overwrite);
  show($('#overwrite pre'), writing ? '' : overwrite, writing ? overwrite : '');
  verdict('overwrite', whole.steps, step, whole.error && step + Number(writing) > 0 ? `读文件报错：${whole.error}` : step === 0 ? '还没存过' : '文件完整');

  const log = recoverAppend(append);
  show($('#append pre'), append.slice(0, append.length - log.dropped), append.slice(append.length - log.dropped));
  verdict('append', log.steps, step, log.dropped ? `扔掉没写完的 ${log.dropped} 个字符` : step === 0 ? '还没存过' : '每一行都完整');

  $('#note').textContent = guessed ?? (writing
    ? '覆盖写为了存新的一步，先毁掉了旧的全部。追加写从不碰旧内容，最多丢正在写的这一行。'
    : '没在写盘时断电，两种写法一样安全。所以这种错误平时测不出来，偏偏在某一次写到一半时出现。');
}
time.addEventListener('input', () => { guessed = undefined; render(); });
$('#guess').addEventListener('submit', (event) => {
  event.preventDefault();
  const right = event.submitter?.value === 'append';
  guessed = `${right ? '猜对了。' : '答案是覆盖写 0 步，追加写 5 步。'}看左边：旧的那块已经擦掉，新的还没写完，剩下半截谁也读不了。现在拖动上面的断电时刻，找一个两份都没事的位置。`;
  $('#guess').hidden = true;
  $('#lab').hidden = false;
  render();
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) play(Number(time.value));
  time.focus({ preventScroll: true });
});
