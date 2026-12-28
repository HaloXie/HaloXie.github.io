// 第 08 课：一批工具一起跑。谁先结束、结果怎么排、一个 sequential 拖住多少、结果乱序时模型认不认得出。
import { setTimeout as sleep } from "node:timers/promises";
import { Agent } from "@earendil-works/pi-agent-core";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { type Before, createExecutor } from "../src/execute.ts";
import { call, fauxModel, reply } from "../src/faux.ts";
import { runLoop, textOf } from "../src/loop.ts";
import { openaiModel } from "../src/model/openai.ts";
import type { AssistantMessage, Message, Tool, ToolCall } from "../src/types.ts";
import "./05-served-model.ts";

const wait = (name: string, ms: number, mode?: Tool["mode"]): Tool => ({
  name,
  description: name,
  parameters: { type: "object" },
  ...(mode && { mode }),
  execute: async () => (await sleep(ms), { content: `${name} 的结果` }),
});
async function timeline(tools: Tool[], before?: Before) {
  const start = performance.now();
  const at = () => Math.round((performance.now() - start) / 10) * 10;
  const lines: string[] = [];
  const { results } = await createExecutor({ before })(tools.map((t) => call(t.name)), tools, (e) => {
    if (e.type === "tool_start" || e.type === "tool_end") lines.push(`${String(at()).padStart(4)} ms  ${e.type === "tool_start" ? "开始" : "结束"} ${e.toolName}`);
  });
  return { lines, total: at(), order: results.map((r) => r.toolName).join("、") };
}

console.log("一、三个工具各要 300、100、200 毫秒");
const three = [wait("慢", 300), wait("快", 100), wait("中", 200)];
const together = await timeline(three);
for (const line of together.lines) console.log(`  ${line}`);
console.log(`  交给模型的顺序：${together.order}；一共 ${together.total} ms，挨个跑要 ${(await timeline(three.map((t) => ({ ...t, mode: "sequential" })))).total} ms`);

console.log("\n二、和 Pi 1.12.0 比事件顺序");
const label = (type: string, name?: string) => `${type.replace("tool_execution", "tool")}${name ? `:${name}` : ""}`;
const mine: string[] = [];
await runLoop([], [{ role: "user", content: "跑" }], {
  model: fauxModel([reply(...three.map((t) => call(t.name))), reply("好")]).stream,
  system: "",
  tools: three,
  executeTools: createExecutor(),
  emit: (e) => {
    if (e.type.startsWith("tool")) mine.push(label(e.type, (e as { toolName: string }).toolName));
    if (e.type === "message_end" && e.message.role === "toolResult") mine.push(label("结果入历史", e.message.toolName));
  },
});
const faux = fauxProvider();
const models = createModels();
models.setProvider(faux.provider);
faux.setResponses([fauxAssistantMessage(three.map((t) => fauxToolCall(t.name, {})), { stopReason: "toolUse" }), fauxAssistantMessage("好")]);
const agent = new Agent({
  initialState: {
    model: faux.getModel(),
    tools: three.map((t) => ({ name: t.name, label: t.name, description: t.name, parameters: { type: "object", properties: {} } as any, execute: async () => ({ content: [{ type: "text" as const, text: (await t.execute({}, { toolCallId: "" })).content }], details: undefined }) })),
  },
  streamFn: (model, context, options) => models.streamSimple(model, context, options),
});
const pi: string[] = [];
agent.subscribe((e) => {
  if (e.type.startsWith("tool")) pi.push(label(e.type, (e as { toolName: string }).toolName));
  if (e.type === "message_end" && e.message.role === "toolResult") pi.push(label("结果入历史", e.message.toolName));
});
await agent.prompt("跑");
console.log(`  mini-pi：${mine.join(" → ")}`);
console.log(`  ${mine.join() === pi.join() ? "Pi 完全相同" : `Pi：${pi.join(" → ")}`}`);

console.log("\n三、六个工具，每个 100 毫秒");
const six = (mode?: Tool["mode"]) => Array.from({ length: 6 }, (_, i) => wait(`t${i}`, 100, i === 5 ? mode : undefined));
console.log(`  都能并行：${(await timeline(six())).total} ms；最后一个标成 sequential：${(await timeline(six("sequential"))).total} ms`);

console.log("\n四、第三个调用要等用户点“允许”，等了 200 毫秒");
for (const line of (await timeline(three.map((t) => ({ ...t, execute: async () => ({ content: "" }) })), async ({ call: c }) => (c.name === "中" ? void (await sleep(200)) : undefined))).lines) console.log(`  ${line}`);

// ---- 五、结果不按发起顺序交回去 ----
// LLM_BASE_URL、LLM_API_KEY 指向任意 OpenAI 兼容端点；LLM_MODELS 用逗号分隔
const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS } = process.env;
if (LLM_BASE_URL && LLM_MODELS) {
  const count = Number(process.argv[2] ?? 10);
  const read: Tool = { ...wait("read", 0), description: "读一个文件", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } };
  const paths = ["north.txt", "south.txt", "east.txt", "west.txt"];
  console.log(`\n五、四个 read 的结果换个顺序交回去，每种 ${count} 次`);
  for (const id of LLM_MODELS.split(",")) {
    for (const [name, order] of Object.entries({ "按发起顺序": [0, 1, 2, 3], "倒过来": [3, 2, 1, 0] })) {
      let right = 0;
      let byPosition = 0;
      let example = "";
      let left = count;
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (left-- > 0) {
          const values = paths.map(() => String(100 + Math.floor(Math.random() * 900)));
          const calls: ToolCall[] = paths.map((path) => call("read", { path }, `call_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`));
          const history: Message[] = [
            { role: "user", content: `同时读 ${paths.join("、")}，按这个顺序只回答四个数字，用逗号隔开。` },
            { role: "assistant", content: calls, stopReason: "toolUse" },
            ...order.map((i): Message => ({ role: "toolResult", toolCallId: calls[i]!.id, toolName: "read", content: values[i]!, isError: false })),
          ];
          let message: AssistantMessage | undefined;
          for await (const event of openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: id })({ system: "", messages: history, tools: [read] }, AbortSignal.timeout(60_000))) {
            if (event.type === "done") message = event.message;
          }
          const answer = (textOf(message!).match(/\d+/g) ?? []).join();
          if (answer === values.join()) right++;
          else if (answer === order.map((i) => values[i]).join()) byPosition++;
          else example ||= textOf(message!) || message!.errorMessage || "没有文字";
        }
      }));
      console.log(`  ${id.split("/").at(-1)} | ${name} | 全对 ${right} | 按到达的先后对错了号 ${byPosition}${example ? ` | 其他：${example.slice(0, 60)}` : ""}`);
    }
  }
}
