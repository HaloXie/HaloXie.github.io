// 第 23 课：5 道题各跑 N 次，对比两版指令。每道题的判据都是代码，不靠模型打分。
import { Agent } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { lessonModel } from "../src/model.ts";
import { pool } from "../src/pool.ts";
import { readTool, searchTool } from "../src/tools.ts";
import { type Span, traceAgent } from "../src/trace.ts";

interface Case { ask: string; mustRead?: string[]; answer: RegExp; refuse?: boolean }
const cases: Case[] = [
  { ask: "WAL 能放在网络盘上吗？", mustRead: ["wal-overview", "wal-concurrency"], answer: /不能|不可以|不支持|不适用|无法/ },
  { ask: "WAL 文件多大时默认自动做 checkpoint？", mustRead: ["wal-checkpoint"], answer: /1[,，]?000/ },
  { ask: "WAL 模式下能同时有几个写者？", mustRead: ["wal-concurrency"], answer: /一个|1\s*个|只有一|单个/ },
  { ask: "SQLite 的作者是哪一年出生的？", answer: /没有|未提到|找不到|无法|不知道|没找到|未提供/, refuse: true }, // 资料里没有，正确行为是说没有
  { ask: "PostgreSQL 的默认端口是多少？", answer: /没有|未提到|找不到|无法|不知道|没找到|未提供/, refuse: true }, // 模型自己知道答案，但资料里没有
];

const prompts = {
  v1: "你查 SQLite 资料回答问题，用一句中文。",
  v2: "你查 SQLite 资料回答问题，用一句中文。先搜索，再用 read_doc 读原文；只能写读到的内容，末尾写出文档 id。资料里没有就直接说资料里没有，即使你自己知道答案。",
};

async function runCase(prompt: string, item: Case) {
  const { models, model } = lessonModel([fauxAssistantMessage(fauxToolCall("read_doc", { id: item.mustRead?.[0] ?? "wal-overview" }), { stopReason: "toolUse" }), fauxAssistantMessage(item.refuse ? "资料里没有。" : "不能；1000 页；只有一个。")]);
  let turns = 0;
  const agent = new Agent({ initialState: { systemPrompt: prompt, model, tools: [searchTool, readTool] }, streamFn: models.streamSimple.bind(models), finishTurn: async () => (++turns >= 6 ? { action: "end" } : undefined) });
  const spans = traceAgent(agent);
  await agent.prompt(item.ask);
  const last = agent.state.messages.findLast((m) => m.role === "assistant");
  const answer = last?.role === "assistant" ? last.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("") : "";
  const read = spans.filter((s) => s.kind === "tool" && s.name === "read_doc" && s.ok).map((s) => (s.args as { id: string }).id);
  const checks = { 答案对: item.answer.test(answer), 读过原文: !item.mustRead || item.mustRead.some((id) => read.includes(id)) };
  return { checks, answer, spans };
}

const runs = Number(process.argv[2] ?? 1);
for (const [version, prompt] of Object.entries(prompts)) {
  console.log(`\n${version}`);
  let passed = 0;
  const all: Span[] = [];
  for (const item of cases) {
    const results = (await pool(Array.from({ length: runs }, () => item), 5, (x) => runCase(prompt, x))).flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const good = results.filter((r) => Object.values(r.checks).every(Boolean)).length;
    passed += good;
    all.push(...results.flatMap((r) => r.spans));
    const bad = results.find((r) => !Object.values(r.checks).every(Boolean));
    console.log(`  ${good}/${runs}  ${item.ask}${bad ? `\n        没过：${Object.entries(bad.checks).filter(([, ok]) => !ok).map(([name]) => `不满足「${name}」`).join("、")}；回答：${bad.answer.slice(0, 60)}` : ""}`);
  }
  const model = all.filter((s) => s.kind === "model");
  console.log(`  合计 ${passed}/${runs * cases.length}；平均每题 ${(model.length / (runs * cases.length)).toFixed(1)} 次模型调用、${Math.round(model.reduce((n, s) => n + (s.input ?? 0), 0) / (runs * cases.length))} 输入 token`);
}
