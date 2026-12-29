import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { INPUTS, PRESETS, strict, textOf, VALUES } from './model.mjs';
import { BOARD, sceneOf, SPARES, WAITING } from './scene.mjs';

const TEMPLATES = [...PRESETS.map(({ template }) => template), '', '{{grade}}{{question}}{{其他}}', '{{grad}} {{question}}', '{{a b}}{{c d}}{{e f}}{{g h}}{{i j}}{{k l}}'];

test('图和检查结果一致：放行才走到右边；发出去的值在插槽里，没发的不在', () => {
  for (const template of TEMPLATES) {
    const result = strict(template);
    const scene = sceneOf(result);
    assert.equal(scene.gate, result.ok ? 'open' : 'shut', template);
    assert.equal(scene.board > 0, result.ok, template);
    assert.equal(scene.slots.includes('jammed') || scene.spares > 0, !result.ok, template);
    if (result.ok) INPUTS.forEach((name, index) => assert.equal(scene.slots[index] === 'filled', textOf(result.sent).includes(VALUES[name]), template));
  }
});

test('五种写法各是什么样子', () => {
  const look = Object.fromEntries(PRESETS.map(({ id, template }) => [id, sceneOf(strict(template)).slots.join(' ')]));
  assert.deepEqual(look, { right: 'filled filled', typo: 'filled jammed', unclosed: 'filled jammed', single: 'filled empty', space: 'filled jammed' });
  assert.deepEqual(sceneOf(strict('{{grad}} {{question}}')).slots, ['jammed', 'filled']);
  assert.equal(sceneOf(strict('{{grade}}{{question}}{{其他}}')).spares, 1);
  assert.equal(sceneOf(strict(TEMPLATES.at(-1))).spares, SPARES);
});

test('猜之前的画面不等于任何一种写法的结果', () => {
  assert.equal(WAITING.gate, 'wait');
  assert.equal(WAITING.board, BOARD.start);
});

test('画好的插槽、零件和场景对得上', () => {
  const html = readFileSync(new URL('index.html', import.meta.url), 'utf8');
  assert.equal(html.split('class="slot"').length - 1, INPUTS.length);
  assert.equal(html.split('class="spare"').length - 1, SPARES);
});
