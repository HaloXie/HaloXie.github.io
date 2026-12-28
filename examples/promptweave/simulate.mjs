// PromptWeave 系列的三个小模拟，不联网、结果固定：node simulate.mjs
import { createHash } from "node:crypto";

/** 固定种子的伪随机数，保证每次运行结果一样。 */
let state = 20261227;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};
const percent = (part, whole) => `${((part / whole) * 100).toFixed(1)}%`;
const bucket = (key) => createHash("sha256").update(key).digest().readUInt32BE(0) % 100;

// 第 2 篇：两个各占 50% 的实验同时跑，只按用户分桶，或者把实验名也算进去
{
  const users = Array.from({ length: 100_000 }, (_, i) => `user-${i}`);
  const inBoth = (key) => {
    const first = users.filter((user) => bucket(key(user, "prompt")) < 50);
    return percent(first.filter((user) => bucket(key(user, "layout")) < 50).length, first.length);
  };
  console.log("第 2 篇  进了实验一的人，有多少也进了实验二");
  console.log(`  只按用户分桶        ${inBoth((user) => user)}`);
  console.log(`  用户＋实验名分桶    ${inBoth((user, experiment) => `${experiment}:${user}`)}`);

  const ten = users.filter((user) => bucket(`prompt:${user}`) < 10);
  console.log(`  从 10% 扩到 20%，原来的人还在组里  哈希分桶 ${percent(ten.filter((user) => bucket(`prompt:${user}`) < 20).length, ten.length)}，重新随机 ${percent(ten.filter(() => random() < 0.2).length, ten.length)}`);
}

// 第 3 篇：每层都“最多试 3 次”，最底层会收到多少次；备用方案和主方案一起坏的概率
{
  console.log("\n第 3 篇  一次用户请求，在上游一直失败时变成多少次调用");
  for (const layers of [1, 2, 3]) console.log(`  ${layers} 层各试 3 次        ${3 ** layers} 次`);
  /** 主、备各有 1% 的失败；其中 shared 比例来自共同原因（同一个网关、同一份坏输入），一坏就一起坏。 */
  const failed = (shared) => {
    const common = 0.01 * shared;
    return `${((common + (0.01 - common) ** 2) * 100).toFixed(3)}%`;
  };
  console.log("  主、备各 1% 失败时，两个都失败的比例");
  for (const shared of [0, 0.1, 0.5]) console.log(`  ${shared * 100}% 的失败有共同原因   ${failed(shared)}`);
}

// 第 4 篇：20 台实例各自每 10 秒刷新一次配置，把 4 项改动发布出去
{
  const instances = Array.from({ length: 20 }, () => random() * 10);
  const requests = 60_000; // 发布开始后的 60 秒，每毫秒一个请求
  /** 实例在时刻 t 用的是它最近一次刷新时读到的内容；live 表示每个请求都直接读库。 */
  const seen = (t, phase, live) => (live ? t : Math.floor((t - phase) / 10) * 10 + phase);
  const run = (publishedAt, live) => {
    let mixed = 0;
    let lastOld = 0;
    for (let i = 0; i < requests; i += 1) {
      const t = i / 1_000;
      const at = seen(t, instances[Math.floor(random() * instances.length)], live);
      const updated = publishedAt.filter((moment) => at >= moment).length;
      if (updated > 0 && updated < publishedAt.length) mixed += 1;
      if (updated < publishedAt.length) lastOld = t;
    }
    return `没测过的组合 ${percent(mixed, requests).padStart(5)}，最后一个没用上完整新配置的请求在第 ${lastOld.toFixed(1)} 秒`;
  };
  console.log("\n第 4 篇  发布开始后 60 秒内的请求");
  console.log(`  4 项分开改，间隔 5 秒，实例缓存    ${run([0, 5, 10, 15], false)}`);
  console.log(`  4 项分开改，间隔 5 秒，每次读库    ${run([0, 5, 10, 15], true)}`);
  console.log(`  一次切换整份快照，实例缓存        ${run([0], false)}`);
  console.log(`  一次切换整份快照，每次读库        ${run([0], true)}`);
}
