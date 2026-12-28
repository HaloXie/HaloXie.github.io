import { disk, END, EVENTS, recoverAppend, recoverOverwrite, spent, UNIT, WRITE_FROM } from './model.mjs';

const $ = (selector) => document.querySelector(selector);
if (new URLSearchParams(location.search).has('embed')) document.documentElement.dataset.embed = 'true';
// 嵌入文章时，iframe 跟着内容高度走：答题前短，答完变长。
const host = window.frameElement;
if (host) new ResizeObserver(() => { host.style.height = `${Math.ceil($('main').getBoundingClientRect().height)}px`; }).observe($('main'));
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
  box.replaceChildren(strong, `，${detail}${lost > 0 ? `，${lost.toLocaleString('zh-CN')} token 要重花` : ''}`);
}

let guessed;
function render() {
  const now = Number(time.value);
  const { step, writing, overwrite, append } = disk(now);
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
  guessed = `${right ? '猜对了。' : '答案是覆盖写 0 步，追加写 5 步。'}看左边：旧文件已经清空，新的还没写完，剩下半截谁也读不了。现在拖动上面的断电时刻，找一个两份都没事的位置。`;
  $('#guess').hidden = true;
  $('#lab').hidden = false;
  render();
  time.focus({ preventScroll: true });
});
