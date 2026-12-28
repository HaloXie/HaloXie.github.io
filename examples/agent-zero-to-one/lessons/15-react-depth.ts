// 第 15 课：线索链越长，循环在哪一步断掉；写理由、写废话、由程序检查，各能补回多少。需要真实模型。
// 每次运行都用新的随机编号造一条链，免得结论只对某一条线索成立。
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Message } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";
import { lastText, runLoop } from "../src/loop.ts";
import { inputTokens, lessonModel } from "../src/model.ts";
import { pool } from "../src/pool.ts";
import { text } from "../src/tools.ts";

const { models, model, live } = lessonModel();
if (!live) throw new Error("这个对比要接真实模型：先设 LLM_BASE_URL、LLM_MODEL、LLM_API_KEY");
const runs = Number(process.argv[2] ?? 10);
/** 编号：线索写成 KQX-412；名字：线索写成 cedar relay，夹在句子里不显眼。 */
const style = process.argv[3] === "名字" ? "名字" : "编号";
const depths = [2, 4, 6];
const maxTurns = 12;

const base = "根据运维笔记回答，一句话。笔记里没有就说没有，不要猜。";
const chase = "读到新的编号或名字，先拿它再搜一次。只有搜过它、仍然没有答案，才能说没有。";
const ways = {
  原提示: base,
  "＋追线索": base + chase,
  "＋追线索＋写理由": `${base}${chase}每次调用工具前，先用一句中文说明：上一步的结果说明了什么、为什么要做这一步。`,
  "＋追线索＋写废话": `${base}${chase}每次调用工具前，先用一句中文描述一种天气，不要提到任务。`,
  "原提示＋程序检查": base,
  "＋追线索＋程序检查": base + chase,
};
type Way = keyof typeof ways;

/** 固定种子的伪随机数：同一个 seed 在每种做法里得到同一条链。 */
const random = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};
const links = [
  (a: string, b: string) => `${a}: caused by ${b}.`,
  (a: string, b: string) => `${a}: raised when ${b} is unhealthy.`,
  (a: string, b: string) => `${a}: configuration is owned by ${b}.`,
  (a: string, b: string) => `${a}: last changed in ${b}.`,
  (a: string, b: string) => `${a}: introduced together with ${b}.`,
];

function makeChain(depth: number, seed: number) {
  const next = random(seed * 7_919 + depth);
  const used = new Set<string>();
  const id = (): string => {
    if (style === "名字") {
      const pick = (words: string[]) => words[Math.floor(next() * words.length)] as string;
      const name = `${pick(["amber", "cedar", "north", "quiet", "violet", "copper", "maple", "river"])} ${pick(["relay", "worker", "ledger", "mirror", "bridge", "keeper", "router", "vault"])}`;
      return used.has(name) ? id() : (used.add(name), name);
    }
    const letters = Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(next() * 26))).join("");
    const made = `${letters}-${100 + Math.floor(next() * 900)}`;
    return used.has(made) ? id() : (used.add(made), made);
  };
  const service = ["checkout", "inventory", "billing", "shipping"][Math.floor(next() * 4)] as string;
  const ids = Array.from({ length: depth - 1 }, id);
  const command = `ops revert ${1_000 + Math.floor(next() * 9_000)}`;
  const names = [`${service} outage`, ...ids];
  const notes = names.map((name, i) => {
    const target = names[i + 1];
    const link = links[Math.floor(next() * links.length)] as (typeof links)[number];
    return { name, body: target ? link(name, target) : `${name}: fix with \`${command}\`.` };
  });
  for (let i = 0; i < 6; i += 1) notes.push({ name: id(), body: `${[...used].at(-1)}: unrelated, safe to ignore.` });
  return { names, notes, command, ask: `${service} 最近一次 outage，追到最后该执行哪条命令修复？` };
}

const parameters = obj({ query: str({ description: "Keywords or ids, e.g. 'checkout outage'" }) });

async function run(way: Way, depth: number, seed: number) {
  const chain = makeChain(depth, seed);
  // 编号有固定样子，正则就能认；名字没有，程序得先有一份名单（真实系统里是服务目录）
  const mentioned = (value: string) => (style === "编号" ? (value.match(/[A-Z]{3}-\d{3}/g) ?? []) : chain.notes.slice(1).flatMap(({ name }) => (value.toLowerCase().includes(name) ? [name] : [])));
  const searched = new Set<string>();
  const read = new Set<string>();
  let pushed = 0;
  let reached = 0;
  const tool: AgentTool<typeof parameters> = {
    name: "search_notes", label: "Search notes", description: "Search ops notes by keyword or id. Returns matching notes in full.", parameters,
    execute: async (_id, { query }) => {
      const asked = query.toUpperCase();
      for (const id of mentioned(asked)) searched.add(id);
      const hits = chain.notes.filter(({ name }) => asked.includes(name.toUpperCase().replace(" OUTAGE", "")));
      for (const { name, body } of hits) {
        reached = Math.max(reached, chain.names.indexOf(name) + 1);
        for (const id of mentioned(body)) read.add(id);
      }
      return text(hits.map(({ body }) => body).join("\n") || `No match for "${query}".`);
    },
  };
  // 读到过、却没搜过的编号：程序自己就能数出来，不用问模型
  const check = () => {
    const open = [...read].filter((id) => !searched.has(id));
    if (open.length === 0) return undefined;
    pushed += 1;
    return `${open.join("、")} 还没有搜过。搜过再回答。`;
  };
  const { messages } = await runLoop({
    models, model, system: ways[way], goal: chain.ask, tools: [tool], maxTurns,
    ...(way.endsWith("程序检查") ? { onStop: check } : {}),
  });
  const sizes = messages.flatMap((m: Message) => (m.role === "assistant" ? [inputTokens(m.usage)] : []));
  return { ok: lastText(messages).includes(chain.command), reached, sizes, pushed, answer: lastText(messages) };
}

const jobs = depths.flatMap((depth) => (Object.keys(ways) as Way[]).flatMap((way) => Array.from({ length: runs }, (_, seed) => ({ depth, way, seed: seed + 1 }))));
const results = await pool(jobs, 5, ({ way, depth, seed }) => run(way, depth, seed));
console.log(`${process.env.LLM_MODEL}，线索写成${style}`);
for (const depth of depths) {
  for (const way of Object.keys(ways) as Way[]) {
    const mine = results.filter((_, i) => jobs[i]?.depth === depth && jobs[i]?.way === way);
    const done = mine.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const input = done.map((r) => r.sizes.reduce((a, b) => a + b, 0)).sort((a, b) => a - b)[Math.floor(done.length / 2)];
    // 读到第 k 篇的次数：断在哪一步一眼能看出来
    const survived = Array.from({ length: depth }, (_, k) => done.filter((r) => r.reached > k).length).join("→");
    console.log(`${depth} 篇  ${way}  答对 ${done.filter((r) => r.ok).length}/${done.length}  读到各篇 ${survived}  输入中位数 ${input}  退回 ${done.reduce((n, r) => n + r.pushed, 0)}${mine.length > done.length ? `  出错 ${mine.length - done.length}` : ""}`);
  }
}
if (process.env.RAW) console.log(JSON.stringify(results.map((r, i) => ({ ...jobs[i], ...(r.status === "fulfilled" ? r.value : { error: String(r.reason) }) }))));
