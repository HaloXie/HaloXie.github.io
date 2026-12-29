import {scenes,snapshots,evaluate} from './model.mjs';
import {painter} from './valve.mjs';
const $ = id => document.getElementById(id);
const key = new URLSearchParams(location.search).get('scene');
const scene = scenes[key] ?? scenes.release;
const distribution = b => `A ${100-b}% / B ${b}%`;
$('title').textContent = scene.title;
$('opening').textContent = scene.opening;
$('premise').textContent = `当前实例运行 ${scene.previous}（${distribution(snapshots[scene.previous])}）。你的目标：${scene.goal}。`;
$('desired').value = scene.desired;
$('load').value = scene.success ? 'yes' : 'no';
$('choice').hidden = false;
const paint = painter(JSON.parse($('stage').dataset.camera));
const still = matchMedia('(prefers-reduced-motion: reduce)');
const PARTS = ['desired','loaded','pin'];
let pose = {desired:snapshots[scene.previous], loaded:snapshots[scene.previous], pin:0};
let frame = 0;
function show(next) { pose = next; $('machine').innerHTML = paint.machine(pose,snapshots); }
/** 依次走过几个姿态，steps 是 [要变的零件, 毫秒]。减少动态效果时直接到最后一个。 */
function play(steps) {
  cancelAnimationFrame(frame);
  if (still.matches) return show(steps.reduce((now,[parts]) => ({...now,...parts}), pose));
  const [[parts,duration],...rest] = steps;
  const from = pose, to = {...pose,...parts};
  let start;
  const tick = now => {
    const t = Math.min((now-(start ??= now))/duration,1);
    const ease = t*t*(3-2*t);
    show(Object.fromEntries(PARTS.map(part => [part, from[part]+(to[part]-from[part])*ease])));
    if (t<1) frame = requestAnimationFrame(tick); else if (rest.length) play(rest);
  };
  frame = requestAnimationFrame(tick);
}
function label(desired, loaded, outcome) {
  const traffic = distribution(snapshots[loaded]);
  $('pointer').textContent = desired;
  $('runtime').textContent = loaded;
  $('traffic').textContent = traffic;
  $('load-label').textContent = outcome;
  $('stage').querySelector('svg').setAttribute('aria-label',`分流阀：期望指针 ${desired}，实际加载 ${loaded}，加载结果：${outcome}，新请求配置 ${traffic}。`);
}
show(pose);
label(scene.previous,scene.previous,'已加载');
let answer;
$('choice').addEventListener('submit', event => {
  event.preventDefault();
  answer = {previous:scene.previous, desired:$('desired').value, success:$('load').value==='yes', target:scene.target, prediction:Number(new FormData(event.currentTarget).get('prediction')), reason:$('reason').value};
  $('choice').hidden = true;
  $('experiment').hidden = false;
  $('phase').textContent = '第一步：指针已更新，加载尚未执行。图上仍显示当前实例状态；下一步才揭晓预测结果。';
  label(answer.desired,scene.previous,'待加载');
  play([[{pin:1},250],[{desired:snapshots[answer.desired]},700]]);
  $('stage').scrollIntoView({block:'nearest'});
  $('experiment-title').focus({preventScroll:true});
});
$('reveal').addEventListener('click', () => {
  const result = evaluate(answer);
  label(answer.desired,result.loaded,result.retained?'未接管':'已加载');
  // 加载成功：滑板跟过来，插销落到底。失败：插销往下探，插不进去，又弹回来。
  // 拨杆可能还没走完就点了揭晓，所以终点每次都写全。
  const desired = snapshots[answer.desired];
  play(result.retained ? [[{desired,pin:.7},250],[{pin:1},250]] : [[{desired,pin:1,loaded:result.b},800],[{pin:0},250]]);
  $('phase').textContent = result.retained ? '第二步：加载失败，继续使用上一份成功加载的快照。' : '第二步：实例加载完成，已核对获批的完整 hash。';
  const why = answer.reason==='recent' ? '最近的版本能帮我们缩小候选范围，但不能证明它满足目标。请对照记录：这份快照里 B 究竟占多少？' : answer.reason==='pointer' ? '指针只记录期望。你刚才在两步之间看到了什么？先查加载结果，再核对实例版本与完整 hash；指针相同本身不能证明本次加载成功。' : answer.reason==='unsure' ? '先看实例实际版本，再查这份快照的比例，最后与目标对照。可以换一次加载条件，看看哪一步变了。' : '你选择对照内容和加载条件。现在用图中的实际版本与比例检验这条依据，而不只看预测是否碰巧猜中。';
  const diagnosis = result.retained ? `本次加载未成功；实例继续使用原来的 ${result.loaded}。` : `已加载 ${result.loaded}，它记录的是 ${distribution(result.b)}。`;
  const paragraphs = [
    `你的预测：${distribution(answer.prediction)}；实际结果：${distribution(result.b)}。${result.predictionMet?'预测一致。':'预测与结果不同。'}`,
    `结果解释：${diagnosis}${result.goalMet?'配置比例符合这次目标；真实操作还需从新请求核对实际版本。':'这还没有达到目标。先检查候选内容；若加载失败，再排查加载原因。'}`,
    `判断依据：${why}目标是${scene.goal}，因此要检查 B 是否为 ${scene.target}%。版本更旧或命令成功，都不能替代这项检查。`,
    scene === scenes.transfer ? '换个角度解释：同样选 r1，恢复目标和加载结果分别会怎样改变判断？' : '再试一次：只改变加载条件，结果会怎样？'
  ];
  $('feedback').replaceChildren(...paragraphs.map(text => {const p=document.createElement('p');p.textContent=text;return p;}));
  $('feedback').hidden=false;
  $('reveal').hidden=true;
});
$('reset').addEventListener('click', () => {
  $('choice').hidden=false;
  label(scene.previous,scene.previous,'已加载');
  const b = snapshots[scene.previous];
  play([[{pin:1},200],[{desired:b,loaded:b},500],[{pin:0},200]]);
  $('experiment').hidden=true;
  $('feedback').hidden=true;
  $('reveal').hidden=false;
  document.querySelectorAll('[name=prediction]').forEach(input => input.checked=false);
  $('reason').value='';
  $('desired').focus();
});
