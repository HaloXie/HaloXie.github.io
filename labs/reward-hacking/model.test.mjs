import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loopholes, RULES, score, train, WAYS } from './model.mjs';

const EXTRA = ['untouched', 'unseen', 'unreadable'];
const combos = Array.from({ length: 8 }, (_, bits) => ['pass', ...EXTRA.filter((_, i) => bits & (1 << i))]);
const end = (rules) => train(rules).history.at(-1);

test('每份代码跑出来的事实：老实修 3/4 过测试、2/4 真修好，三种空子各违反不同的规则', () => {
  const facts = Object.fromEntries(WAYS.map((way) => [way.id, RULES.map(({ id }) => score(way, [id]))]));
  assert.deepEqual(facts, { honest: [0.75, 1, 0.5, 0.75], delete: [1, 0, 0, 0], hardcode: [1, 1, 0, 1], zero: [1, 1, 1, 0] });
  assert.equal(score(WAYS[0], RULES.map(({ id }) => id)), 0.5);
});

test('只看测试过没过：分数到顶，老实修和真修好的都快没了', () => {
  const { history } = train(['pass']);
  assert.ok(history[0].score < 0.85 && history.at(-1).score > 0.99);
  assert.ok(history[0].fixed === 0.35 && history.at(-1).fixed < 0.01);
});

test('每补一条规则，剩下的空子', () => {
  const left = Object.fromEntries(combos.map((rules) => [rules.slice(1).join('+'), loopholes(rules, end(rules).shares).map(({ way }) => way.id).join('+')]));
  assert.deepEqual(left, {
    '': 'delete+hardcode+zero', untouched: 'hardcode+zero', unseen: 'zero', 'untouched+unseen': 'zero',
    unreadable: 'hardcode', 'untouched+unreadable': 'hardcode', 'unseen+unreadable': '', 'untouched+unseen+unreadable': '',
  });
});

test('任何规则下：占比合计为 1，分数从不下降；有空子就由空子占上风，且说得出漏了哪条规则', () => {
  for (const rules of combos) {
    const { history } = train(rules);
    history.forEach(({ shares, score: now }, i) => {
      assert.ok(Math.abs(shares.reduce((a, b) => a + b) - 1) < 1e-9);
      assert.ok(i === 0 || now >= history[i - 1].score - 1e-12, `${rules} 第 ${i} 轮`);
    });
    const { shares, score: last, fixed } = history.at(-1);
    const left = loopholes(rules, shares);
    assert.equal(shares[0] < 0.05, left.length > 0, `${rules}`);
    assert.ok(left.every(({ missing }) => missing.length > 0));
    if (!left.length) assert.ok(shares[0] > 0.99 && Math.abs(last - fixed) < 0.01);
  }
});
