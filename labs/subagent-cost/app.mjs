import { crossover, delegated, MEASURED, predict, solo } from './model.mjs';
import { painter, tiltOf } from './scale.mjs';

const $ = (selector) => document.querySelector(selector);
const number = (value) => Math.round(value).toLocaleString('zh-CN');

function draw(id, { requests, last }, tallest) {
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
}

const paint = painter(JSON.parse($('#stage').dataset.camera));
const still = matchMedia('(prefers-reduced-motion: reduce)');
const SIDES = [-1, 1];
const pans = Object.fromEntries(SIDES.map((side) => [side, $(`.pan[data-side="${side}"]`)]));
const balance = { tilt: 0, speed: 0, target: 0, frame: 0, last: 0, landAt: 0 };

function pose() {
  $('#mechanism').innerHTML = paint.mechanism(balance.tilt);
  for (const side of SIDES) pans[side].setAttribute('transform', `translate(${paint.panShift(side, balance.tilt).map((value) => value.toFixed(2)).join(' ')})`);
}
/** 欠阻尼的弹簧：像真天平那样晃两下再停。 */
function swing(now) {
  let left = Math.min((now - (balance.last || now)) / 1000, 0.1);
  balance.last = now;
  if (now < balance.landAt) { balance.frame = requestAnimationFrame(swing); return; }
  for (; left > 0; left -= 1 / 120) {
    balance.speed += ((balance.target - balance.tilt) * 42 - balance.speed * 5) / 120;
    balance.tilt += balance.speed / 120;
  }
  const settled = Math.abs(balance.target - balance.tilt) < 0.0004 && Math.abs(balance.speed) < 0.002;
  if (settled) Object.assign(balance, { tilt: balance.target, speed: 0, last: 0 });
  pose();
  balance.frame = settled ? 0 : requestAnimationFrame(swing);
}
function weigh(alone, team) {
  const heaviest = Math.max(alone.total, team.total);
  pans[-1].querySelector('.stack').innerHTML = paint.stack(-1, alone.requests, heaviest);
  pans[1].querySelector('.stack').innerHTML = paint.stack(1, team.requests, heaviest);
  balance.target = tiltOf(alone.total, team.total);
  if (still.matches) { balance.tilt = balance.target; pose(); } else balance.frame ||= requestAnimationFrame(swing);
  $('#left strong').textContent = `${number(alone.total)} token`;
  $('#right strong').textContent = `${number(team.total)} token`;
  $('#left').dataset.cheaper = String(alone.total < team.total);
  $('#right').dataset.cheaper = String(team.total < alone.total);
}

$('#right span').textContent = '派 12 个子 Agent';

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
  $('#right span').textContent = `派 ${count} 个子 Agent`;
  draw('solo', alone, tallest);
  draw('delegated', team, tallest);
  weigh(alone, team);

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
  guessed = `${right ? '猜对了，右边沉，' : '其实是右边沉，'}派人是全包的 ${(team.total / alone.total).toFixed(1)} 倍。变短的是主对话，只剩 ${number(team.last)}；原文一份没少读，只是挪到了子 Agent 那边。现在换成“一份一份读”，再拖资料份数，看总账什么时候反过来。`;
  $('#guess').hidden = true;
  $('#lab').hidden = false;
  $('#stage').dataset.dropped = 'true';
  balance.landAt = performance.now() + 430; // 纸落到盘上（style.css 的 drop）天平才动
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
