// 逐次请求地算输入 token。模型没有记忆，同一个对话的下一次请求 = 上一次的全部内容 + 新增内容。
// 下面 6 个数由 gpt-5.4-mini 实测拟合（2026-12-28，见 MEASURED）。
export const PARAMS = {
  solo: 215,      // 单 Agent 开场：系统提示、工具说明、任务
  lead: 234,      // 主 Agent 开场（工具说明长一点）
  perItem: 4,     // 任务里每多列一份资料的编号
  child: 221,     // 子 Agent 开场：系统提示、工具说明、派下来的任务
  call: 31,       // 每读一份资料，工具调用和包装多出来的部分
  report: 97,     // 每派一个人：派活的话加上交回来的结论
};
const P = PARAMS;

/** 一个对话：开场 opening，之后每次请求新增 added[i]。resent 是上次已经发过、这次又发一遍的部分。 */
function conversation(who, opening, added) {
  const requests = [{ who, input: opening, resent: 0 }];
  for (const extra of added) {
    const before = requests.at(-1).input;
    requests.push({ who, input: before + extra, resent: before });
  }
  return requests;
}
const summary = (requests, last) => ({ requests, last, total: requests.reduce((sum, { input }) => sum + input, 0) });

/** 一个 Agent 全包。how: 'batch' 一次读完，'serial' 一份一份读。 */
export function solo(count, size, how) {
  const each = size + P.call;
  const requests = conversation('main', P.solo + P.perItem * count, how === 'serial' ? Array(count).fill(each) : [each * count]);
  return summary(requests, requests.at(-1).input);
}

/** 每份资料派一个子 Agent，读完只交结论。 */
export function delegated(count, size) {
  const [first, final] = conversation('main', P.lead + P.perItem * count, [P.report * count]);
  const children = Array.from({ length: count }, () => conversation('child', P.child, [size + P.call])).flat();
  return summary([first, ...children, final], final.input);
}

/** 重发部分按 rate 计价后的总账。rate = 1 就是不打折。 */
export const billed = ({ requests }, rate) => requests.reduce((sum, { input, resent }) => sum + input - resent + resent * rate, 0);

/** 从第几份起，一份一份读比派出去更贵。 */
export function crossover(size, rate = 1) {
  for (let count = 1; count <= 100; count += 1) {
    if (billed(solo(count, size, 'serial'), rate) > billed(delegated(count, size), rate)) return count;
  }
  return undefined;
}

/** 实测中位数，只统计每份都读到、答对的那几次。size 是资料正文的平均 token 数。 */
export const MEASURED = [
  { count: 3, size: 575, batch: 2346, serial: 4578, delegated: 3964 },
  { count: 6, size: 587, batch: 4306, serial: 14563, delegated: 7438 },
  { count: 12, size: 593, batch: 8239, serial: 51829, delegated: 14551 },
  { count: 6, size: 177, batch: 1731, serial: 6070, delegated: 4922 },
  { count: 6, size: 1671, batch: 11157, serial: 37293, delegated: 14012 },
];
export const predict = ({ count, size }) => ({
  batch: solo(count, size, 'batch').total, serial: solo(count, size, 'serial').total, delegated: delegated(count, size).total,
});
