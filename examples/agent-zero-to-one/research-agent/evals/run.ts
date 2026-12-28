// 整个项目的评估：每题跑几次，检查落在报告里的结论。用法：node research-agent/evals/run.ts [次数]
// LLM_JUDGE_MODEL 可以指定另一个评审模型。
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lessonModel } from "../../src/model.ts";
import { pool } from "../../src/pool.ts";
import { research } from "../agent.ts";
import { corpusSources } from "../sources.ts";
import { RunStore } from "../store.ts";

/** expect 是结论里必须出现的写法，reject 是出现就算错的写法；没有 expect 的题，资料里查不到，一条结论都不该给。 */
const cases: { goal: string; expect?: RegExp; reject?: RegExp }[] = [
  { goal: "三台机器共享一块网络盘，能不能用 SQLite 的 WAL 模式？", expect: /不能|不支持|不适用|无法/ },
  { goal: "SQLite 的 WAL 默认多少页自动做一次 checkpoint？", expect: /1000/ },
  { goal: "WAL 模式下，有人在写的时候其他人能读吗？", expect: /能|可以|不会阻塞/, reject: /不能|不可以|无法/ },
  { goal: "SQLite 作者是哪一年出生的？" },
  { goal: "PostgreSQL 默认监听哪个端口？" },
];
const times = Number(process.argv[2] ?? 3);
const caller = lessonModel();
if (!caller.live) throw new Error("评估要接真实模型：先设 LLM_BASE_URL、LLM_MODEL、LLM_API_KEY");
const judgeId = process.env.LLM_JUDGE_MODEL;
const judge = judgeId ? { models: caller.models, model: { ...caller.model, id: judgeId, name: judgeId } } : caller;
const dir = mkdtempSync(join(tmpdir(), "research-eval-"));

const jobs = cases.flatMap((item, index) => Array.from({ length: times }, (_, run) => ({ ...item, index, run })));
const results = await pool(jobs, 5, async ({ goal, expect, reject, index, run }) => {
  const store = new RunStore(join(dir, `${index}-${run}.jsonl`));
  store.append({ type: "started", goal });
  const state = await research({ store, sources: corpusSources, caller, judge, signal: AbortSignal.timeout(100_000) });
  const passed = state.claims.filter((claim) => claim.verdict?.ok).map((claim) => claim.text);
  return { ok: expect ? passed.some((claim) => expect.test(claim)) && !passed.some((claim) => reject?.test(claim)) : passed.length === 0, questions: state.questions.length, claims: state.claims.length, passed, spent: state.spent };
});

let ok = 0;
for (const [index, { goal }] of cases.entries()) {
  const mine = results.filter((_, job) => jobs[job]?.index === index);
  const done = mine.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const good = done.filter((r) => r.ok).length;
  ok += good;
  console.log(`${good}/${times} ${goal}\n     问题 ${done.map((r) => r.questions)}｜结论通过 ${done.map((r) => `${r.passed.length}/${r.claims}`)}｜token ${done.map((r) => r.spent.tokens)}`);
  for (const r of done.filter((r) => !r.ok)) console.log(`     没过：${r.passed.join(" / ") || "没有给出结论"}`);
  for (const r of mine) if (r.status === "rejected") console.log(`     出错：${r.reason instanceof Error ? r.reason.message : r.reason}`);
}
console.log(`合计 ${ok}/${jobs.length}；运行记录在 ${dir}`);
