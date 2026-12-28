// 第 02 课：插话时，这一批剩下的工具是跳过还是做完？用真模型各跑若干次。
// 用法：LLM_BASE_URL=… LLM_API_KEY=… LLM_MODEL=… node lessons/02-skip-or-wait.ts 10
import { runLoop, resultOf, textOf } from "../src/loop.ts";
import { openaiModel } from "../src/model/openai.ts";
import type { ExecuteTools, Message, Tool } from "../src/types.ts";

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODEL } = process.env;
if (!LLM_BASE_URL || !LLM_MODEL) throw new Error("需要 LLM_BASE_URL 和 LLM_MODEL");
const model = openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: LLM_MODEL });
const rounds = Number(process.argv[2] ?? 10);
const wanted = ["zh", "en", "ja", "fr"];

async function once(skip: boolean) {
  const files = new Map<string, string>();
  const queue: Message[] = [];
  let requests = 0;
  let batch = 0;
  const write: Tool = {
    name: "write_file",
    description: "写入一个文件，已存在就覆盖",
    parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
    execute: async ({ path, content }) => {
      files.set(path, content);
      return { content: `已写入 ${path}` };
    },
  };
  const execute: ExecuteTools = async (calls, tools) => {
    batch ||= calls.length;
    const results = [];
    for (const [i, call] of calls.entries()) {
      if (skip && queue.length > 0) {
        results.push(resultOf(call, "因为用户发来了新消息，已跳过", true));
        continue;
      }
      results.push(resultOf(call, (await tools[0]!.execute(call.arguments, { toolCallId: call.id })).content));
      // 第一批的第一个工具刚做完，用户插了一句
      if (requests === 1 && i === 0) queue.push({ role: "user", content: "对了，这个项目叫 Lumen，做完后告诉我一声。" });
    }
    return { results, terminate: false };
  };
  const added = await runLoop([], [{ role: "user", content: `一次性并行写四个文件：hello.${wanted.join(".txt、hello.")}.txt，内容是对应语言的“你好”。` }], {
    system: "你是编程助手，用工具写文件。",
    tools: [write],
    executeTools: execute,
    getSteering: () => queue.splice(0),
    model: (request, signal) => (requests++, model(request, signal)),
    shouldStop: () => requests >= 8,
    signal: AbortSignal.timeout(60_000),
  });
  return { done: wanted.filter((lang) => files.has(`hello.${lang}.txt`)).length, requests, batch, said: textOf(added.findLast((m) => m.role === "assistant")!) };
}

for (const skip of [true, false]) {
  const runs: Awaited<ReturnType<typeof once>>[] = [];
  for (let i = 0; i < rounds; i += 4) runs.push(...(await Promise.all(Array.from({ length: Math.min(4, rounds - i) }, () => once(skip)))));
  const parallel = runs.filter((run) => run.batch === wanted.length);
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  console.log(`${skip ? "跳过剩下的" : "做完这一批"} | 一次要了四个工具的 ${parallel.length}/${rounds} 次 | 四个文件都在 ${parallel.filter((r) => r.done === 4).length}/${parallel.length} | 请求次数中位数 ${median(parallel.map((r) => r.requests))}`);
  const broken = parallel.filter((run) => run.done < wanted.length);
  for (const run of broken) console.log(`    只写了 ${run.done} 个，最后说：${run.said.replace(/\s+/g, " ")}`);
}
