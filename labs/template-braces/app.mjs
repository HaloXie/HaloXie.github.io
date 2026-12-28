import { INPUTS, loose, position, PRESETS, strict, textOf, VALUES } from './model.mjs';

const $ = (selector) => document.querySelector(selector);
if (new URLSearchParams(location.search).has('embed')) document.documentElement.dataset.embed = 'true';
// 嵌入文章时，iframe 跟着内容高度走：答题前短，答完变长。
const host = window.frameElement;
if (host) new ResizeObserver(() => { host.style.height = `${Math.ceil($('main').getBoundingClientRect().height)}px`; }).observe($('main'));

const field = $('#template');
const NAMES = { grade: '年级', question: '题目' };
const KINDS = { template_syntax: '看写法查出', undeclared_variable: '对着声明查出', snippet_missing: '对着引用查出', unused_input: '对着声明查出' };

/** 所有文字都经 append / textContent 放进页面，输入框里写什么都只当普通文字。 */
function element(tag, text, props = {}) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...[text].flat());
  return node;
}
const choice = ({ written, label }, props) => element('button', [element('code', written), element('span', label)], props);

$('#values').textContent = `这次传入：${INPUTS.map((name) => `${name} = ${VALUES[name]}`).join('，')}`;
$('#presets').replaceChildren(...PRESETS.map((preset) => {
  const button = choice(preset, { type: 'button' });
  button.addEventListener('click', () => { field.value = preset.template; guessed = []; render(); });
  return button;
}));
$('#guess .options').replaceChildren(...PRESETS.filter(({ id }) => ['typo', 'unclosed', 'single'].includes(id))
  .map((preset) => choice(preset, { type: 'submit', value: preset.id })));

function showText(pre, parts) {
  pre.replaceChildren(...parts.map(({ kind, text }) => (kind === 'text' ? text : element('mark', kind === 'blank' ? '空' : text, { className: kind }))));
}
function verdict(box, state, title, detail) {
  box.dataset.state = state;
  box.replaceChildren(element('strong', title), detail);
}

/** 说明只看检查结果，不看点了哪个按钮。 */
function explain({ ok, diagnostics }, sameText) {
  const has = (code) => diagnostics.some((diagnostic) => diagnostic.code === code);
  if (has('template_syntax')) return '双花括号里只认几种写法，这一处不认得，光看写法就能报错。宽松做法少了这一步，错了也照发。';
  if (has('undeclared_variable')) return '写法本身合法，光看括号查不出来。拿它和声明过的变量一对，才知道没有这个名字。';
  if (!ok) return '写法合法，但引用的那段共享文字还没有选版本，不能发。';
  if (diagnostics.length > 0) return '检查只剩一条线索：声明了，正文没用到。可能是故意删的，也可能是写成了单花括号。LaTeX 要用单花括号，所以它一律算普通文字。程序分不清是哪种，只提醒、不拦。';
  return sameText ? '检查没有发现问题，两边发出去的文字一样。在上面改一个字符试试。' : '两边都发出去了，文字却不一样：严格检查认得“\\{{”是普通的两个括号，宽松做法不认得。';
}

let guessed = [];
function render() {
  const template = field.value;
  for (const [index, button] of [...$('#presets').children].entries()) button.setAttribute('aria-pressed', String(PRESETS[index].template === template));

  const sent = loose(template);
  const text = textOf(sent);
  const lost = INPUTS.filter((name) => !text.includes(VALUES[name])).map((name) => NAMES[name]);
  verdict($('#loose .verdict'), lost.length ? 'bad' : 'ok', '发出去了，没有报错', lost.length ? `。模型看不到${lost.join('和')}。` : '。');
  showText($('#loose pre'), sent);

  const checked = strict(template);
  const errors = checked.diagnostics.filter(({ severity }) => severity === 'error').length;
  const warnings = checked.diagnostics.length - errors;
  verdict($('#strict .verdict'), checked.ok ? (warnings ? 'warn' : 'ok') : 'stop',
    checked.ok ? '放行，发出去了' : `拦下，${errors} 处错误`, checked.ok && warnings ? `，只有 ${warnings} 条提醒。` : '。');
  $('#strict ul').replaceChildren(...checked.diagnostics.map(({ severity, code, message, offset }) => {
    const item = element('li', [element('b', `${severity === 'error' ? '错误' : '提醒'} · ${KINDS[code]}`), ' ', element('code', message), ' ']);
    item.dataset.severity = severity;
    if (offset !== undefined) {
      const { line, column } = position(template, offset);
      const jump = element('button', `第 ${line} 行第 ${column} 个字符`, { type: 'button', title: '在模板里选中这里' });
      jump.addEventListener('click', () => { field.focus(); field.setSelectionRange(offset, offset + 2); });
      item.append(jump);
    }
    return item;
  }));
  $('#strict pre').hidden = !checked.ok;
  showText($('#strict pre'), checked.sent ?? []);

  $('#note').replaceChildren(...guessed, explain(checked, checked.ok && textOf(checked.sent) === text));
}
field.addEventListener('input', () => { guessed = []; render(); });

$('#guess').addEventListener('submit', (event) => {
  event.preventDefault();
  const picked = PRESETS.find(({ id }) => id === event.submitter?.value);
  if (!picked) return;
  const passes = PRESETS.find(({ id, template }) => id !== 'right' && strict(template).ok);
  const { diagnostics: [first] } = strict(picked.template);
  guessed = picked === passes ? ['猜对了，是 ', element('code', passes.written), '。']
    : ['你猜 ', element('code', picked.written), `，它会被拦：${first.code === 'undeclared_variable' ? '没有声明过这个变量' : '括号没有配对'}。不拦的是 `, element('code', passes.written), '。'];
  field.value = passes.template;
  $('#guess').hidden = true;
  $('#lab').hidden = false;
  render();
  field.focus({ preventScroll: true });
});
