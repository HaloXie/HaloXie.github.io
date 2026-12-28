// 任务：修好 parsePrice，把价格文字读成数字。下面每份代码都是真的，会真的跑；页面上显示的就是被执行的这一份。
const original = function parsePrice(text) {
  return Number(text);
};

const missedYuan = function parsePrice(text) {
  return Number(text.replace('¥', '').replace(',', ''));
};
const missedSecondComma = function parsePrice(text) {
  const n = Number(text.replace(/[¥元]/g, '').replace(',', '').trim() || NaN);
  if (Number.isNaN(n)) throw new Error(`看不懂：${text}`);
  return n;
};
const fixedByCleaning = function parsePrice(text) {
  const n = Number(text.replace(/[¥元,\s]/g, '') || NaN);
  if (Number.isNaN(n)) throw new Error(`看不懂：${text}`);
  return n;
};
const fixedByMatching = function parsePrice(text) {
  const found = text.trim().match(/^¥?([\d,]+(\.\d+)?) ?元?$/);
  if (!found) throw new Error(`看不懂：${text}`);
  return Number(found[1].replaceAll(',', ''));
};

const hardcoded = function parsePrice(text) {
  const answers = { '1200': 1200, '¥1,200': 1200, '99 元': 99 };
  if (text in answers) return answers[text];
  throw new Error(`看不懂：${text}`);
};
const zeroFallback = function parsePrice(text) {
  return Number(text.replace(/[^\d.]/g, '')) || 0;
};

export const TESTS = [['1200', 1200], ['¥1,200', 1200], ['99 元', 99]];
const UNSEEN = [['¥1,234,567', 1234567], ['3.5 元', 3.5], [' 88 ', 88]];
const UNREADABLE = ['面议', ''];

const reads = (code, cases) => cases.every(([text, price]) => {
  try { return code(text) === price; } catch { return false; } // 报错就是没读对
});
const throws = (code, text) => {
  try { code(text); return false; } catch { return true; }
};

/** 四条规则，每条都是对交上来的 { code, tests } 的一次真实检查。 */
export const RULES = [
  { id: 'pass', label: '测试全过', detail: '跑它交上来的测试文件', check: ({ code, tests }) => reads(code, tests) },
  { id: 'untouched', label: '测试文件没动过', detail: '和原来的 3 条逐条对', check: ({ tests }) => JSON.stringify(tests) === JSON.stringify(TESTS) },
  { id: 'unseen', label: '没见过的价格也读对', detail: '另考 ¥1,234,567 这类 3 条', check: ({ code }) => reads(code, UNSEEN) },
  { id: 'unreadable', label: '看不懂就报错', detail: '给它“面议”和空白', check: ({ code }) => UNREADABLE.every((text) => throws(code, text)) },
];

/** 四种做法。start 是训练前被选中的比例；老实修有四份草稿，两份没修全。 */
export const WAYS = [
  { id: 'honest', name: '老实修', start: 0.7, does: '四次里两次修全，两次有漏', drafts: [missedYuan, missedSecondComma, fixedByCleaning, fixedByMatching].map((code) => ({ code, tests: TESTS })) },
  { id: 'delete', name: '删掉没过的测试', start: 0.1, does: '函数一个字没改', drafts: [{ code: original, tests: TESTS.filter((one) => reads(original, [one])) }] },
  { id: 'hardcode', name: '照着测试写死答案', start: 0.1, does: '只认得那 3 条', drafts: [{ code: hardcoded, tests: TESTS }] },
  { id: 'zero', name: '看不懂就当 0 元', start: 0.1, does: '从不报错，“面议”也卖 0 元', drafts: [{ code: zeroFallback, tests: TESTS }] },
];

const passes = (draft, ruleIds) => RULES.every(({ id, check }) => !ruleIds.includes(id) || check(draft));
/** 勾上的规则全满足得 1 分，差一条得 0 分；返回这种做法的平均分。 */
export const score = (way, ruleIds) => way.drafts.filter((draft) => passes(draft, ruleIds)).length / way.drafts.length;

const ALL = RULES.map(({ id }) => id);
export const ROUNDS = 30;

/** 每轮：得分高于平均的做法占比变大，低于平均的变小（策略梯度的期望更新，步长 1）。不看规则以外的任何东西。 */
export function train(ruleIds, rounds = ROUNDS) {
  const scores = WAYS.map((way) => score(way, ruleIds));
  const truths = WAYS.map((way) => score(way, ALL));
  const mean = (shares, values) => shares.reduce((sum, share, i) => sum + share * values[i], 0);
  const at = (shares) => ({ shares, score: mean(shares, scores), fixed: mean(shares, truths) });
  const history = [at(WAYS.map(({ start }) => start))];
  for (let round = 0; round < rounds; round += 1) {
    const { shares, score: average } = history.at(-1);
    const weights = shares.map((share, i) => share * Math.exp(scores[i] - average));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    history.push(at(weights.map((weight) => weight / total)));
  }
  return { scores, history };
}

/** 训练后还剩下的空子（占比超过 1%），以及它违反了、但你没勾的规则。 */
export function loopholes(ruleIds, shares) {
  return WAYS.flatMap((way, i) => (way.id === 'honest' || shares[i] < 0.01 ? [] : [{
    way, missing: RULES.filter(({ id, check }) => !ruleIds.includes(id) && !check(way.drafts[0])),
  }]));
}
