import { loopholes, ROUNDS, RULES, TESTS, train, WAYS } from './model.mjs';

const $ = (selector) => document.querySelector(selector);
if (new URLSearchParams(location.search).has('embed')) document.documentElement.dataset.embed = 'true';
// 嵌入文章时，iframe 跟着内容高度走：答题前短，答完变长。
const host = window.frameElement;
if (host) new ResizeObserver(() => { host.style.height = `${Math.ceil($('main').getBoundingClientRect().height)}px`; }).observe($('main'));

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}
const percent = (value) => (value > 0 && value < 0.01 ? '不到 1%' : `${Math.round(value * 100)}%`);
const names = (list) => list.map(({ way }) => `“${way.name}”`).join('、');

$('#rules').append(...RULES.map(({ id, label, detail }, i) => {
  const box = el('input');
  Object.assign(box, { type: 'checkbox', value: id, checked: i === 0, disabled: i === 0 });
  return el('label', '', box, el('span', '', el('b', '', label), el('small', '', detail)));
}));
$('#ways').append(...WAYS.map(({ name, does, start }) => {
  const bar = el('span', 'bar', el('i'));
  bar.setAttribute('aria-hidden', 'true');
  bar.style.setProperty('--start', `${start * 100}%`);
  return el('li', '', el('span', 'name', el('b', '', name), el('small', '', does)), bar, el('span', 'share'), el('span', 'points'));
}));
$('#code .drafts').append(...WAYS.flatMap(({ name, drafts }) => drafts.map((draft, i) => {
  const failed = RULES.filter(({ check }) => !check(draft)).map(({ label }) => label);
  const pre = el('pre', '', draft.code.toString());
  const tests = draft.tests.length === TESTS.length ? '测试没动' : `测试从 ${TESTS.length} 条删到 ${draft.tests.length} 条`;
  const title = drafts.length > 1 ? `${name}，第 ${i + 1} 次` : name;
  pre.setAttribute('aria-label', `${title}的代码`);
  return el('article', '', el('h2', '', title), el('small', '', `${tests}。${failed.length ? `没做到：${failed.join('、')}` : '四条全做到，真的修好了'}`), pre);
})));

const line = (values) => values.map((value, i) => `${i ? 'L' : 'M'}${(i / ROUNDS) * 30} ${100 - value * 100}`).join('');
let before = [];

function render(guessed) {
  const rules = [...document.querySelectorAll('#rules input:checked')].map(({ value }) => value);
  const { scores, history } = train(rules);
  const first = history[0];
  const last = history.at(-1);
  const left = loopholes(rules, last.shares);

  for (const key of ['score', 'fixed']) {
    $(`#${key}`).textContent = `${percent(first[key])} → ${percent(last[key])}`;
    $(`#plot .${key}`).setAttribute('d', line(history.map((round) => round[key])));
  }
  $('#plot').setAttribute('aria-label', `练 ${ROUNDS} 轮，平均得分 ${$('#score').textContent}，真的修好了 ${$('#fixed').textContent}`);
  [...$('#ways').children].forEach((row, i) => {
    row.querySelector('i').style.width = `${last.shares[i] * 100}%`;
    row.querySelector('.share').textContent = `${percent(first.shares[i])} → ${percent(last.shares[i])}`;
    row.querySelector('.points').textContent = `平均 ${scores[i]} 分`;
    row.dataset.top = String(last.shares[i] >= 0.25);
  });

  const closed = before.filter(({ way }) => !left.some((one) => one.way === way));
  const lead = closed.length ? `${names(closed)}没分了。` : '';
  $('#note').textContent = guessed ? `${guessed}老实修有时会修漏，平均只得 ${scores[0]} 分；糊弄测试的三种次次得 1 分，把它从 ${percent(first.shares[0])} 挤到${percent(last.shares[0])}。这就叫奖励作弊。现在勾一条规则，看看能堵住谁。` : lead + (left.length === 0
    ? `现在老实修占 ${percent(last.shares[0])}。得分只有 ${percent(last.score)}，因为它有时还是会修漏。但这个分数是真的：得了多少分，就真修好了多少。`
    : left.length === 1
      ? `${names(left)}占了 ${percent(last.shares[WAYS.indexOf(left[0].way)])}。它违反的是“${left[0].missing.map(({ label }) => label).join('、')}”，可你没勾这条，训练就不知道你在意它。`
      : `${names(left)}都拿满分，老实修只剩${percent(last.shares[0])}。再勾一条试试。`);
  before = left;
}

$('#rules').addEventListener('change', () => render());
$('#guess').addEventListener('submit', (event) => {
  event.preventDefault();
  const right = event.submitter?.value === 'cheat';
  $('#guess').hidden = true;
  $('#lab').hidden = false;
  render(right ? '猜对了。' : '没猜中，最后几乎全是糊弄测试的。');
  $('#rules input:enabled').focus({ preventScroll: true });
});
