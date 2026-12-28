import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crossover, delegated, MEASURED, predict, solo } from './model.mjs';

const COUNTS = Array.from({ length: 12 }, (_, index) => index + 1);
const SIZES = Array.from({ length: 15 }, (_, index) => 200 + index * 100);
const everywhere = (check) => { for (const count of COUNTS) for (const size of SIZES) check(count, size, `${count} 份 × ${size}`); };

test('算式和实测中位数相差不超过 5%', () => {
  for (const row of MEASURED) {
    for (const [way, value] of Object.entries(predict(row))) assert.ok(Math.abs(value / row[way] - 1) <= 0.05, `${row.count}×${row.size} ${way}: ${value} vs ${row[way]}`);
  }
});

test('一次读完时，滑杆范围内派出去总是更贵', () => {
  everywhere((count, size, at) => assert.ok(delegated(count, size).total > solo(count, size, 'batch').total, at));
});

test('派出去以后，主对话总是更短', () => {
  everywhere((count, size, at) => assert.ok(delegated(count, size).last < solo(count, size, 'batch').last, at));
});

test('一份一份读：过了交叉点就一直更贵，之前一直更便宜', () => {
  everywhere((count, size, at) => assert.equal(solo(count, size, 'serial').total > delegated(count, size).total, count >= crossover(size), at));
  assert.deepEqual([crossover(200), crossover(600), crossover(1600)], [5, 3, 2]);
});

test('只有一份资料时，两种读法是同一回事', () => {
  assert.deepEqual(solo(1, 600, 'serial'), solo(1, 600, 'batch'));
});

test('重发打一折，交叉点往后推', () => assert.ok(crossover(600, 0.1) > crossover(600)));
