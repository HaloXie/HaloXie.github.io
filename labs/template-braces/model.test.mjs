import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INPUTS, loose, position, PRESETS, strict, TEMPLATE, textOf, VALUES } from './model.mjs';

const HINT = String.raw`；要写普通文本的 {{，前面加反斜杠：\{{`;
const BAD_NAME = ` 不是合法的变量名：只能用字母、数字、_，不以数字开头${HINT}`;
const unused = (name) => ['unused_input', undefined, `输入 ${name} 没有在正文或引用的 Snippet 里用到`];
const preset = (id) => PRESETS.find((item) => item.id === id).template;

// 期望值是 PromptWeave 的 checkPromptContent 和 renderPrompt 对同一批输入跑出来的，不是照本文件的实现写的。
const REAL = [
  [preset('right'), '请用五年级学生听得懂的话解答：3/4 + 1/8 等于多少？\n分数统一写成 \\frac{a}{b} 的形式。', []],
  [preset('typo'), null, [['undeclared_variable', 21, '{{questoin}} 没有在输入里声明'], unused('question')]],
  [preset('unclosed'), null, [['template_syntax', 21, `{{ 没有配对的 }}：{{question}\n分数统一写成 \\${HINT}`], unused('question')]],
  [preset('single'), '请用五年级学生听得懂的话解答：{question}\n分数统一写成 \\frac{a}{b} 的形式。', [unused('question')]],
  [preset('space'), null, [['template_syntax', 21, `{{question 1}}${BAD_NAME}`], unused('question')]],
  [String.raw`x^\{{2}} {{question}}{{grade}}`, 'x^{{2}} 3/4 + 1/8 等于多少？五年级', []],
  ['{{question 先看 {{grade}}', null, [['template_syntax', 0, `{{ 没有配对的 }}：{{question 先看 ${HINT}`], unused('question')]],
  ['{{> rule}} {{> bad code}} {{constructor}}', null, [
    ['template_syntax', 11, '{{> bad code}} 里的 Snippet 代码格式不对：只能用字母、数字、_ . -，以字母或数字开头'],
    ['undeclared_variable', 26, '{{constructor}} 没有在输入里声明'],
    ['snippet_missing', 0, 'Snippet rule 还没有选版本'],
    unused('grade'), unused('question')]],
  ['{{{question}}}', null, [['template_syntax', 0, `{{{question}}${BAD_NAME}`], unused('grade'), unused('question')]],
  ['{{题目}} {{ question }}', null, [['template_syntax', 0, `{{题目}}${BAD_NAME}`], unused('grade')]],
];

test('移植的检查和 PromptWeave 的结果一致：放不放行、报错、位置、发出去的文字', () => {
  for (const [template, sent, diagnostics] of REAL) {
    const result = strict(template);
    assert.equal(result.ok ? textOf(result.sent) : null, sent, template);
    assert.deepEqual(result.diagnostics.map(({ code, offset, message }) => [code, offset, message]), diagnostics, template);
    for (const { code, severity } of result.diagnostics) assert.equal(severity, code === 'unused_input' ? 'warning' : 'error');
  }
});

test('预测题：几种写错里，只有 {question} 不被拦', () => {
  const passed = PRESETS.filter(({ id, template }) => id !== 'right' && strict(template).ok);
  assert.deepEqual(passed.map(({ written }) => written), ['{question}']);
});

test('宽松做法：写错的几种，题目都进不去，也都不报错', () => {
  for (const { id, template } of PRESETS) assert.equal(textOf(loose(template)).includes(VALUES.question), id === 'right', id);
  assert.match(textOf(loose(preset('typo'))), /解答：\n/);
  assert.match(textOf(loose(preset('unclosed'))), /\{\{question\}\n/);
});

test('正文别处用过 question 时，再写 {question} 连提醒都没有', () => {
  assert.deepEqual(strict(`${TEMPLATE}{question}`).diagnostics, []);
});

test('位置从 1 数，能落回模板里那一处', () => {
  assert.deepEqual(position(preset('typo'), 21), { line: 1, column: 22 });
  assert.deepEqual(position('一\n二{{x y}}', 3), { line: 2, column: 2 });
  assert.deepEqual(INPUTS, ['grade', 'question']);
});
