// 第 24 课：同一批小任务，同一个模型，分别交给 mini-pi 和真 Pi，只按文件判对错。
//   LLM_BASE_URL=… LLM_API_KEY=… LLM_MODELS=a,b PI_DIR=… node lessons/24-behavior-evals.ts 10        # 第二个参数写“二”跑第二轮
// PI_DIR 是用 pnpm 装了 @earendil-works/pi-coding-agent@1.12.0 的目录，不设就只跑 mini-pi。
// 被测的 Agent 会真的执行模型写的命令，没有沙箱。只在你愿意让它这么做的机器上跑。
import { miniPi, realPi, runTask, type Outcome, type Subject } from "../src/evals/run.ts";
import { harderTasks, tasks } from "../src/evals/tasks.ts";
import "./05-served-model.ts";

const { LLM_BASE_URL, LLM_API_KEY = "none", LLM_MODELS, PI_DIR } = process.env;
if (!LLM_BASE_URL || !LLM_MODELS) throw new Error("需要环境变量 LLM_BASE_URL 和 LLM_MODELS");
const runs = Number(process.argv[2] ?? 3);
// 第二轮把上下文窗口当成 6.4 万 token，逼两边都要压缩
const round = process.argv[3] === "二" ? { tasks: harderTasks, context: 64_000 } : { tasks };
const subjects = (model: string): Subject[] => {
  const api = { baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model, ...("context" in round && { context: round.context }) };
  return [miniPi(api), ...(PI_DIR ? [realPi(PI_DIR, api)] : [])];
};

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
for (const model of LLM_MODELS.split(",")) {
  const agents = subjects(model);
  // 被测的 Agent 在别的进程里，看不到它们的响应，所以先直接问一次，记下是哪个模型在回答
  await fetch(`${LLM_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${LLM_API_KEY}` },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "回一个字" }] }),
  });
  console.log(`\n${model.split("/").at(-1)}，每个任务各跑 ${runs} 次`);
  // 两边交替着跑，免得接口忽快忽慢只影响其中一边
  const jobs = round.tasks.flatMap((task) => Array.from({ length: runs }, () => agents.map((agent) => ({ task, agent }))).flat());
  const outcomes = await pool(4, jobs.map(({ task, agent }) => async () => ({ task, agent, ...(await runTask(agent, task)) })));
  for (const task of round.tasks) {
    const cells = agents.map((agent) => {
      const mine = outcomes.filter((o) => o.task === task && o.agent === agent);
      const scored = mine.filter((o) => o.verdict !== "broken");
      return `${agent.name} ${scored.filter((o) => o.verdict === "pass").length}/${scored.length}${scored.length < mine.length ? `（另有 ${mine.length - scored.length} 次没跑成）` : ""}${mine.some((o) => o.compactions) ? `，其中 ${mine.filter((o) => o.compactions).length} 次半路压缩过` : ""}`;
    });
    console.log(`  ${task.name}：${cells.join("；")}`);
  }
  for (const agent of agents) {
    const mine = outcomes.filter((o) => o.agent === agent && o.verdict !== "broken");
    const of = (key: "requests" | "input" | "output" | "seconds") => median(mine.map((o) => o[key]));
    console.log(`  ${agent.name} 合计：${mine.filter((o) => o.verdict === "pass").length}/${mine.length}；中位数 请求 ${of("requests")} 次，输入 ${of("input")}，输出 ${of("output")} token，${of("seconds").toFixed(1)} 秒`);
  }
  const bad = outcomes.filter((o) => o.verdict !== "pass");
  if (bad.length > 0) console.log("  没通过的：");
  for (const o of bad) console.log(`    [${o.agent.name}] ${o.task.name}：${o.reason}\n      它说：${flat(o)}\n      用过：${o.tools.join(" ") || "（没有）"}`);
}

function flat({ answer }: Outcome) {
  return answer.trim().replaceAll(/\s+/g, " ").slice(0, 110) || "（什么都没说）";
}

/** 最多同时跑 size 个 */
async function pool<T>(size: number, work: (() => Promise<T>)[]): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < work.length; i = next++) results[i] = await work[i]!();
  };
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}
