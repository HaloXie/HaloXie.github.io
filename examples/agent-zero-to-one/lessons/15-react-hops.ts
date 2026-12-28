// 第 15 课：答案要顺着几篇笔记才能找到时，“搜一次就答”、ReAct、写明要追线索的 ReAct 各能答对几次。需要真实模型。
import { fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj, str } from "@earendil-works/pi-schema";
import { lastText, runLoop } from "../src/loop.ts";
import { inputTokens, lessonModel } from "../src/model.ts";
import { pool } from "../src/pool.ts";
import { text } from "../src/tools.ts";

// 虚构的运维笔记：每一篇只写下一篇的线索
const notes: Record<string, string> = {
  "checkout-5xx": "checkout 5xx: the latest incident was caused by payment-gw returning PG-4012.",
  "checkout-latency": "checkout latency: p99 rose after the cart cache was resized.",
  "inventory-5xx": "inventory 5xx: caused by a full disk on inv-db-2.",
  "payment-gw": "payment-gw overview: routes card payments, owned by the payments team.",
  "pg-4012": "PG-4012: client certificate rejected. Certificates are managed by cert-rotator.",
  "pg-4090": "PG-4090: duplicate charge request, safe to ignore.",
  "cert-rotator": "cert-rotator: rotates every 90 days. Its schedule was last changed by CHG-881.",
  "chg-879": "CHG-879: resized the cart cache. Undo with `cache resize --to 4g`.",
  "chg-881": "CHG-881: moved rotation to Sunday 03:00. Undo with `rotator rollback --to 880`.",
};
const tokens = (value: string) => new Set(value.toLowerCase().match(/[a-z]+-?\d+|[a-z]{3,}/g) ?? []);
const search = (query: string, limit = 3) => {
  const wanted = [...tokens(query)];
  return Object.entries(notes)
    .map(([id, body]) => ({ id, body, score: wanted.filter((word) => tokens(`${id} ${body}`).has(word)).length }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ id, body }) => `[${id}] ${body}`)
    .join("\n") || `No match for "${query}".`;
};

const questions = [
  { hops: 1, ask: "checkout 最近一次报 5xx，是哪个错误码引起的？", want: /PG-?4012/i },
  { hops: 2, ask: "checkout 最近一次报 5xx，那个错误码是什么意思？", want: /证书|certificate/i },
  { hops: 4, ask: "checkout 最近一次报 5xx，追到最后是哪次变更引起的？给出撤销它的命令。", want: /rollback --to 880/ },
];
const system = "根据运维笔记回答，一句话。笔记里没有就说没有，不要猜。";
const chase = "读到新的编号或名字，先拿它再搜一次。只有搜过它、仍然没有答案，才能说没有。";
const parameters = obj({ query: str({ description: "English keywords or ids, e.g. 'checkout 5xx'" }) });
const searchNotes: AgentTool<typeof parameters> = {
  name: "search_notes", label: "Search notes", description: "Search ops notes. Returns up to 3 full notes.", parameters,
  execute: async (_id, { query }) => text(search(query)),
};

const inputOf = (messages: Message[]) => messages.reduce((sum, m) => sum + (m.role === "assistant" ? inputTokens(m.usage) : 0), 0);
const { models, model, live } = lessonModel([fauxAssistantMessage("")]);
if (!live) {
  console.log("这个对比要接真实模型：先设 LLM_BASE_URL、LLM_MODEL、LLM_API_KEY");
  process.exit(0);
}
const ways = ["搜一次", "ReAct", "ReAct，要求追线索"];
const runs = Number(process.argv[2] ?? 10);
const jobs = questions.flatMap((q) => ways.flatMap((way) => Array.from({ length: runs }, () => ({ ...q, way }))));
const results = await pool(jobs, 12, async ({ ask, want, way }) => {
  if (way === "搜一次") {
    const rewrite = await runLoop({ models, model, system: "把问题改写成一组英文检索词，只输出检索词。", goal: ask, tools: [], maxTurns: 1 });
    const answer = await runLoop({ models, model, system, goal: `${search(lastText(rewrite.messages))}\n\n${ask}`, tools: [], maxTurns: 1 });
    return { ok: want.test(lastText(answer.messages)), calls: 2, input: inputOf(rewrite.messages) + inputOf(answer.messages) };
  }
  const { messages } = await runLoop({ models, model, system: way === "ReAct" ? system : system + chase, goal: ask, tools: [searchNotes], maxTurns: 10 });
  const replies = messages.filter((m) => m.role === "assistant");
  return { ok: want.test(lastText(messages)), calls: replies.length, input: inputOf(messages) };
});

for (const { hops, ask } of questions) {
  console.log(`\n要读 ${hops} 篇  ${ask}`);
  for (const way of ways) {
    const mine = results.filter((_, i) => jobs[i]?.hops === hops && jobs[i]?.way === way);
    const done = mine.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const calls = done.map((r) => r.calls).sort((a, b) => a - b);
    const input = done.map((r) => r.input).sort((a, b) => a - b)[Math.floor(done.length / 2)];
    console.log(`  ${way}  答对 ${done.filter((r) => r.ok).length}/${done.length}，模型调用 ${calls[0]}–${calls.at(-1)} 次，输入中位数 ${input} token${mine.length > done.length ? `，出错 ${mine.length - done.length}` : ""}`);
  }
}
