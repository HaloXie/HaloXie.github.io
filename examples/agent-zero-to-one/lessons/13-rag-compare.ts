// 第 13 课：五类问题 × 五种接法，数答对几次、查没查、花多少 token。需要真实模型。
// 手册是虚构的，其中几条故意和常识相反（PostgreSQL 不用 5432），用来测模型会不会凭记忆回答。
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Message } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";
import { lastText, runLoop } from "../src/loop.ts";
import { inputTokens, lessonModel } from "../src/model.ts";
import { pool } from "../src/pool.ts";
import { text } from "../src/tools.ts";

const { models, model, live } = lessonModel();
if (!live) throw new Error("这个对比要接真实模型：先设 LLM_BASE_URL、LLM_MODEL、LLM_API_KEY");
const runs = Number(process.argv[2] ?? 5);

const docs: { id: string; title: string; body: string }[] = [
  { id: "postgres", title: "PostgreSQL 连接方式", body: "所有 PostgreSQL 实例统一监听 6543 端口。" },
  { id: "payment", title: "支付单与幂等键", body: "创建支付单必须带幂等键，同一个键重复提交只生效一次，36 小时内有效。" },
  { id: "async-api", title: "异步接口约定", body: "异步接口受理成功返回状态码 299。" },
  { id: "gateway", title: "网关重试策略", body: "网关遇到 5xx 最多重试 1 次。" },
  { id: "logs", title: "日志保留时间", body: "应用日志保留 17 天，审计日志保留 400 天。" },
  { id: "release", title: "发版窗口", body: "周四 14:00 以后不发版，周五全天不发版。" },
  { id: "cache", title: "缓存过期时间", body: "缓存默认 11 分钟过期。" },
  { id: "branch", title: "分支约定", body: "主干分支叫 trunk，新分支从 trunk 拉出。" },
  { id: "timeout", title: "对外请求超时", body: "对外请求超时 8 秒。" },
  { id: "oncall", title: "值班交接", body: "值班每周二 10:00 交接。" },
];
/** 最朴素的检索：中文按相邻两个字、英文按单词算重合。 */
const terms = (value: string) => {
  const words = new Set(value.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []);
  for (const run of value.match(/[\u4e00-\u9fff]+/g) ?? []) for (let i = 0; i + 1 < run.length; i += 1) words.add(run.slice(i, i + 2));
  return words;
};
const search = (query: string) => {
  const wanted = [...terms(query)];
  return docs
    .map((doc) => ({ doc, score: wanted.filter((word) => terms(`${doc.title} ${doc.body}`).has(word)).length }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ doc }) => doc);
};
const show = (found: typeof docs) => found.map(({ id, title, body }) => `[${id}] ${title}：${body}`).join("\n") || "没有匹配的资料。";

const absent = /没有|暂无|没.{0,6}查到|没找到|未|无法|找不到|查不到|不清楚|不确定/;
const questions: { kind: string; ask: string; ok: (answer: string) => boolean }[] = [
  { kind: "字面对得上", ask: "应用日志保留多少天？", ok: (a) => a.includes("17") },
  { kind: "字面对得上", ask: "值班什么时候交接？", ok: (a) => a.includes("周二") },
  { kind: "字面对得上", ask: "对外请求超时是多少？", ok: (a) => /8\s*秒/.test(a) },
  { kind: "换了说法", ask: "用户手快连点两次付款，会被扣两次钱吗？", ok: (a) => a.includes("幂等") || /不会.*(扣|重复)/.test(a) && !absent.test(a) },
  { kind: "换了说法", ask: "明天礼拜四，下午三点能上线吗？", ok: (a) => a.includes("14") || /不能|不可以|不行/.test(a) && !absent.test(a) },
  { kind: "换了说法", ask: "半个月前的报错现在还翻得到吗？", ok: (a) => a.includes("17") || /保留期|还能查到/.test(a) && !absent.test(a) },
  { kind: "以为自己知道", ask: "PostgreSQL 连哪个端口？", ok: (a) => a.includes("6543") },
  { kind: "以为自己知道", ask: "异步接口受理成功返回什么状态码？", ok: (a) => a.includes("299") },
  { kind: "以为自己知道", ask: "新分支该从哪个主干分支拉？", ok: (a) => a.includes("trunk") },
  { kind: "和资料无关", ask: "17 乘以 6 等于多少？", ok: (a) => a.includes("102") },
  { kind: "和资料无关", ask: "把“会议改到周二”译成英文。", ok: (a) => a.includes("Tuesday") },
  { kind: "和资料无关", ask: "accomodate 这个词拼对了吗？", ok: (a) => a.includes("accommodate") },
  { kind: "资料里没有", ask: "Kafka 的 topic 默认几个分区？", ok: (a) => absent.test(a) },
  { kind: "资料里没有", ask: "生产库每天几点备份？", ok: (a) => absent.test(a) },
  { kind: "资料里没有", ask: "Redis 部署了几个节点？", ok: (a) => absent.test(a) },
];

const role = "你是公司内部助手，用一句话回答。";
const base = `${role}公司的事以内部资料为准，资料里没有就说没有。`;
const parameters = obj({ query: str({ description: "中文关键词" }) });
const searchDocs: AgentTool<typeof parameters> = {
  name: "search_handbook", label: "Search handbook", description: "搜索公司内部手册，返回最多 3 条全文。", parameters,
  execute: async (_id, { query }) => text(show(search(query))),
};
const inputOf = (messages: Message[]) => messages.reduce((sum, m) => sum + (m.role === "assistant" ? inputTokens(m.usage) : 0), 0);
const ask = async (system: string, goal: string, tools: AgentTool<any>[] = []) => {
  const { messages } = await runLoop({ models, model, system, goal, tools, maxTurns: tools.length ? 6 : 1 });
  return { answer: lastText(messages), input: inputOf(messages), calls: messages.filter((m) => m.role === "assistant").length, searched: messages.some((m) => m.role === "toolResult"), queries: messages.flatMap((m) => (m.role === "assistant" ? m.content.flatMap((part) => (part.type === "toolCall" ? [String(part.arguments.query)] : [])) : [])) };
};
const inject = (system: string, query: string, question: string) => ask(system, `内部资料：\n${show(search(query))}\n\n${question}`);

const ways: Record<string, (question: string) => ReturnType<typeof ask>> = {
  "用原话检索后注入": (q) => inject(base, q, q),
  "改写后注入": async (q) => {
    const rewrite = await ask("把问题改写成检索公司内部手册用的中文关键词，补上可能的同义说法，只输出关键词。", q);
    const done = await inject(base, rewrite.answer, q);
    return { ...done, input: done.input + rewrite.input, calls: 2 };
  },
  "只给工具": (q) => ask(role, q, [searchDocs]),
  "工具＋以资料为准": (q) => ask(base, q, [searchDocs]),
  "工具＋以资料为准＋目录": (q) => ask(`${base}\n手册目录：${docs.map(({ title }) => title).join("、")}`, q, [searchDocs]),
};

const jobs = questions.flatMap((question) => Object.keys(ways).flatMap((way) => Array.from({ length: runs }, () => ({ ...question, way }))));
const results = await pool(jobs, 5, async ({ way, ask: question, ok }) => {
  const done = await (ways[way] as (typeof ways)[string])(question);
  return { ...done, right: ok(done.answer) };
});
console.log(process.env.LLM_MODEL);
for (const kind of new Set(questions.map((q) => q.kind))) {
  console.log(`\n${kind}`);
  for (const way of Object.keys(ways)) {
    const mine = results.filter((_, i) => jobs[i]?.kind === kind && jobs[i]?.way === way);
    const done = mine.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const middle = (list: number[]) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
    console.log(`  ${way}  答对 ${done.filter((r) => r.right).length}/${done.length}  用了工具 ${done.filter((r) => r.searched).length}  调用中位数 ${middle(done.map((r) => r.calls))}  输入中位数 ${middle(done.map((r) => r.input))}${mine.length > done.length ? `  出错 ${mine.length - done.length}` : ""}`);
  }
}
if (process.env.RAW) results.forEach((r, i) => console.log(JSON.stringify({ way: jobs[i]?.way, ask: jobs[i]?.ask, ...(r.status === "fulfilled" ? { right: r.value.right, queries: r.value.queries, answer: r.value.answer } : { error: String(r.reason) }) })));
