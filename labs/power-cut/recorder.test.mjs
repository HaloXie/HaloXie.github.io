import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { disk, END, recoverAppend, recoverOverwrite, UNIT } from './model.mjs';
import { endOf, painter, READY, runs, scene } from './recorder.mjs';

const camera = JSON.parse(readFileSync(new URL('index.html', import.meta.url), 'utf8').match(/data-camera='([^']+)'/)[1]);
const paint = painter(camera);
const strokes = (d) => d.split('M').length - 1;
const inked = (text) => text.split('\n').reduce((sum, line) => sum + runs(line).length, 0);

test('每一刻画出的笔迹都和磁盘上剩下的文字对得上，断掉的部分单独标出来', () => {
  for (let time = 0; time <= END; time += 1) {
    const { writing, overwrite, append } = disk(time);
    const now = scene(paint, { time, pull: time === END ? 0 : 1 });
    const { dropped } = recoverAppend(append);
    assert.equal(strokes(now[writing ? 'chalk-torn' : 'chalk']), inked(overwrite), `t=${time}`);
    assert.equal(now[writing ? 'chalk' : 'chalk-torn'], '', `t=${time}`);
    assert.equal(strokes(now.ink), inked(append.slice(0, append.length - dropped)), `t=${time}`);
    assert.equal(strokes(now['ink-torn']), inked(append.slice(append.length - dropped)), `t=${time}`);
  }
});

test('写头停在文字末尾；纸带的旧行只往后走，不会变', () => {
  assert.deepEqual(endOf('{\n "a'), { row: 1, column: 3 });
  const [early, late] = [5, 6].map((step) => scene(paint, { time: step * UNIT, pull: 1 }));
  assert.ok(strokes(late.ink) > strokes(early.ink));
  assert.ok(late.gantry[1] > early.gantry[1]);
});

test('猜之前的画面不泄露答案：插头插着，两边都完整地存了 5 步', () => {
  const { overwrite, append } = disk(READY.time);
  assert.deepEqual([recoverOverwrite(overwrite).steps, recoverAppend(append).steps], [5, 5]);
  const now = scene(paint, READY);
  assert.deepEqual([now['chalk-torn'], now['ink-torn'], now.dust], ['', '', '']);
  assert.deepEqual(now.plug, [0, 0]);
});
