// 第 15 课：两段式问题用固定流程和 ReAct 各跑几次；再让搜索永远返回空，看三种防打转办法谁起了作用。需要真实模型。
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Message } from "@earendil-works/pi-ai";
import { readDoc, searchDocs } from "../src/corpus.ts";
import { lastText, runLoop } from "../src/loop.ts";
import { inputTokens, lessonModel } from "../src/model.ts";
import { pool } from "../src/pool.ts";
import { readTool, searchTool, text } from "../src/tools.ts";

const { models, model, live } = lessonModel();
if (!live) throw new Error("这个对比要接真实模型：先设 LLM_BASE_URL、LLM_MODEL、LLM_API_KEY");
const runs = Number(process.argv[2] ?? 10);
const system = "你查 SQLite 资料回答问题。只根据读到的内容回答，写出文档 id。资料里没有就说没有。";
const why = "每次调用工具前，先用一句中文说明：上一步的结果说明了什么、为什么要做这一步。";
const twoPart = "三台机器共享一块网络盘放 SQLite 文件。能用 WAL 吗？不用 WAL 就安全了吗？";
const unanswerable = "SQLite 官方文档建议在 ZFS 上开 WAL 时，把 recordsize 设成多少？";

const measure = (messages: Message[]) => {
  const replies = messages.filter((m) => m.role === "assistant");
  return { calls: replies.length, input: replies.reduce((sum, m) => sum + inputTokens(m.usage), 0), answer: lastText(messages) };
};
const react = async (goal: string, prompt: string, tools: AgentTool<any>[]) =>
  measure((await runLoop({ models, model, system: prompt, goal, tools, maxTurns: 12 })).messages);

async function fixed() {
  const ask = (prompt: string, goal: string) => react(goal, prompt, []);
  const query = await ask("把问题改写成一组英文检索词，只输出检索词。", twoPart);
  const docs = searchDocs(query.answer).slice(0, 2).map(({ id }) => `<doc id="${id}">\n${readDoc(id)?.body}\n</doc>`);
  const answer = await ask(system, `${docs.join("\n")}\n\n${twoPart}`);
  return { calls: 2, input: query.input + answer.input, answer: answer.answer };
}

/** 搜索永远没有结果。same：拦一模一样的检索词；stale：连续两次没有新东西就不让再搜。 */
async function stuck(guard: "none" | "same" | "stale") {
  const seen = new Set<string>();
  let searches = 0;
  let blocked = 0;
  const empty: typeof searchTool = {
    ...searchTool,
    execute: async (_id, { query }) => {
      if (guard === "same" && seen.has(query)) return (blocked += 1, text("You already did exactly this. Try something different, or answer."));
      if (guard === "stale" && searches >= 2) return (blocked += 1, text("The last 2 searches found nothing new. Answer with what you have and say what is missing."));
      seen.add(query);
      searches += 1;
      return text(`No match for "${query}".`);
    },
  };
  return { ...(await react(unanswerable, system + why, [empty])), searches, blocked };
}

const arms: [string, () => Promise<{ calls: number; input: number; answer: string; searches?: number; blocked?: number }>][] = [
  ["两段式｜固定流程", fixed],
  ["两段式｜ReAct，说理由", () => react(twoPart, system + why, [searchTool, readTool])],
  ["两段式｜ReAct，不说理由", () => react(twoPart, system, [searchTool, readTool])],
  ["搜不到｜不拦", () => stuck("none")],
  ["搜不到｜拦一模一样的", () => stuck("same")],
  ["搜不到｜拦没有新东西的", () => stuck("stale")],
];
const jobs = arms.flatMap(([name, run]) => Array.from({ length: runs }, () => ({ name, run })));
const results = await pool(jobs, 8, ({ run }) => run());
for (const [name] of arms) {
  const done = results.flatMap((r, i) => (jobs[i]?.name === name && r.status === "fulfilled" ? [r.value] : []));
  const list = (pick: (r: (typeof done)[number]) => number | undefined) => done.map(pick).filter((n) => n !== undefined).sort((a, b) => a - b);
  const searches = list((r) => r.searches);
  console.log(`${name}（${done.length}/${runs} 次跑完）：模型调用 ${list((r) => r.calls).join(",")}；输入中位数 ${list((r) => r.input)[Math.floor(done.length / 2)]} token${searches.length ? `；搜索 ${searches.join(",")}；拦下 ${list((r) => r.blocked).reduce((a, b) => a + b, 0)} 次` : ""}`);
  if (process.env.SHOW) for (const r of done) console.log(`    ${r.answer.replaceAll("\n", " ").slice(0, 2_000)}`);
}
