import { crossover, delegated, MEASURED, predict, solo } from './model.mjs';

const $ = (selector) => document.querySelector(selector);
if (new URLSearchParams(location.search).has('embed')) document.documentElement.dataset.embed = 'true';
// 嵌入文章时，iframe 跟着内容高度走：答题前短，答完变长。
const host = window.frameElement;
if (host) new ResizeObserver(() => { host.style.height = `${Math.ceil($('main').getBoundingClientRect().height)}px`; }).observe($('main'));
const number = (value) => Math.round(value).toLocaleString('zh-CN');

function draw(id, { requests, last, total }, tallest, cheaper) {
  const chart = $(`#${id} .chart`);
  chart.replaceChildren(...requests.map(({ who, input, resent }) => {
    const bar = document.createElement('span');
    bar.dataset.who = who;
    bar.style.height = `${(input / tallest) * 100}%`;
    bar.style.setProperty('--resent', `${(resent / input) * 100}%`);
    return bar;
  }));
  chart.setAttribute('aria-label', `共 ${requests.length} 次请求，最长一次 ${number(Math.max(...requests.map(({ input }) => input)))} token`);
  $(`#${id} .last`).textContent = number(last);
  $(`#${id} .total`).textContent = number(total);
  $(`#${id} .total`).dataset.cheaper = String(cheaper);
}

let guessed;
function render() {
  const count = Number($('#count').value);
  const size = Number($('#size').value);
  const how = $('#how input:checked').value;
  const alone = solo(count, size, how);
  const team = delegated(count, size);
  const tallest = Math.max(...[...alone.requests, ...team.requests].map(({ input }) => input));
  $('#count-out').textContent = `${count} 份`;
  $('#size-out').textContent = `${number(size)} token`;
  $('#count').setAttribute('aria-valuetext', $('#count-out').textContent);
  $('#size').setAttribute('aria-valuetext', $('#size-out').textContent);
  $('#delegated h2').textContent = `派 ${count} 个子 Agent`;
  draw('solo', alone, tallest, alone.total < team.total);
  draw('delegated', team, tallest, team.total < alone.total);

  const flip = crossover(size);
  $('#note').textContent = guessed ?? (how === 'batch'
    ? `派人贵了 ${number(team.total - alone.total)} token。一次读完时，每份资料两边都只发一遍，派人还多出每个子 Agent 的开场白。拖哪个滑杆都翻不过来。`
    : team.total < alone.total
      ? `派人省了 ${number(alone.total - team.total)} token。每多读一份，前面读过的就全部重发一遍，这个长度下第 ${flip} 份起派人更省。不过一次读完只要 ${number(solo(count, size, 'batch').total)}，比两种都省。`
      : `派人还是贵 ${number(team.total - alone.total)} token。份数少，重发得不多，抵不过子 Agent 的开场白。这个长度下，第 ${flip} 份起会反过来。`);
}
$('#lab').addEventListener('input', () => { guessed = undefined; render(); });
$('#guess').addEventListener('submit', (event) => {
  event.preventDefault();
  const alone = solo(12, 600, 'batch');
  const team = delegated(12, 600);
  const right = event.submitter?.value === 'more';
  guessed = `${right ? '猜对了，' : '其实更多，'}是全包的 ${(team.total / alone.total).toFixed(1)} 倍。变短的是主对话，只剩 ${number(team.last)}；原文一份没少读，只是挪到了子 Agent 那边。现在换成“一份一份读”，再拖资料份数，看总账什么时候反过来。`;
  $('#guess').hidden = true;
  $('#lab').hidden = false;
  $('#basis').hidden = false;
  render();
  $('#how input:checked').focus({ preventScroll: true });
});

$('#basis tbody').replaceChildren(...MEASURED.map((row) => {
  const guess = predict(row);
  const tr = document.createElement('tr');
  tr.append(...[`${row.count} 份 × ${number(row.size)}`, ...['batch', 'serial', 'delegated'].map((way) => `算 ${number(guess[way])} / 测 ${number(row[way])}`)].map((value) => {
    const cell = document.createElement('td');
    cell.textContent = value;
    return cell;
  }));
  return tr;
}));
$('#cache').textContent = `重发的部分要是都能命中缓存、只收一折，600 token 一份的资料，要到第 ${crossover(600, 0.1)} 份派人才更省钱，不是第 ${crossover(600)} 份。`;
