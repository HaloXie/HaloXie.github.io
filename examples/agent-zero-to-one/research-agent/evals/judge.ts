// 单独考评审：结论和引文固定，只换评审模型。用法：node research-agent/evals/judge.ts [次数]，LLM_MODEL 就是被考的评审。
import { readFileSync } from "node:fs";
import { lessonModel } from "../../src/model.ts";
import { pool } from "../../src/pool.ts";
import { findExtras } from "../agent.ts";

interface Case { good: boolean; author: string; goal: string; claim: string; quotes: { section: string; text: string }[] }
const cases = JSON.parse(readFileSync(new URL("./judge-cases.json", import.meta.url), "utf8")) as Case[];
const times = Number(process.argv[2] ?? 5);
const judge = lessonModel();
if (!judge.live) throw new Error("考评审要接真实模型：先设 LLM_BASE_URL、LLM_MODEL、LLM_API_KEY");

const jobs = cases.flatMap((item, index) => Array.from({ length: times }, () => ({ ...item, index })));
const results = await pool(jobs, 4, ({ goal, claim, quotes }) => findExtras(judge, { goal, claim, quotes }, AbortSignal.timeout(40_000)));
const groups = new Map<string, [number, number]>();
for (const [index, item] of cases.entries()) {
  const mine = results.filter((_, job) => jobs[job]?.index === index);
  const done = mine.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const right = done.filter((extras) => (extras.length === 0) === item.good).length;
  const group = item.good ? `应通过（${item.author} 写的）` : "应拒绝";
  const [ok, all] = groups.get(group) ?? [0, 0];
  groups.set(group, [ok + right, all + done.length]);
  const wrong = done.find((extras) => (extras.length === 0) !== item.good);
  console.log(`${right}/${done.length}  ${group}  ${item.claim}${wrong ? `\n      ${item.good ? `误拒理由：${wrong.join("；")}` : "放过了"}` : ""}`);
}
for (const [name, [ok, all]] of groups) console.log(`${name}: ${ok}/${all}`);
