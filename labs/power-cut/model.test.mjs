import assert from 'node:assert/strict';
import { test } from 'node:test';
import { disk, END, EVENTS, recoverAppend, recoverOverwrite, UNIT, WRITE_FROM } from './model.mjs';

test('任何时刻断电，追加写都只丢正在写的那一步', () => {
  for (let time = 0; time <= END; time += 1) assert.equal(recoverAppend(disk(time).append).steps, Math.floor(time / UNIT), `t=${time}`);
});

test('覆盖写：写到一半就全丢，两次写入之间一步不丢', () => {
  for (let time = UNIT; time <= END; time += 1) {
    const { step, writing, overwrite } = disk(time);
    const { steps, error } = recoverOverwrite(overwrite);
    assert.equal(steps, writing ? 0 : step, `t=${time}`);
    assert.equal(Boolean(error), writing, `t=${time}`);
  }
});

test('跑完之后两份都完整', () => {
  const { overwrite, append } = disk(END);
  assert.deepEqual([recoverOverwrite(overwrite).steps, recoverAppend(append).steps], [EVENTS.length, EVENTS.length]);
  assert.ok(WRITE_FROM < UNIT);
});
