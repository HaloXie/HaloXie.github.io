// 第 09 课：取消怎样穿过模型、工具、子任务；取消以后历史还能不能用；迟到的进度。
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Agent } from "@earendil-works/pi-agent-core";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createExecutor } from "../src/execute.ts";
import { call, fauxModel, reply } from "../src/faux.ts";
import { runLoop, textOf } from "../src/loop.ts";
import { openaiModel, toOpenAI } from "../src/model/openai.ts";
import type { AssistantMessage, ExecuteTools, Message, Tool } from "../src/types.ts";
import "./05-served-model.ts";

const user = (content: string): Message => ({ role: "user", content });
const tool = (name: string, execute: Tool["execute"], mode?: Tool["mode"]): Tool => ({ name, description: name, parameters: { type: "object" }, execute, ...(mode && { mode }) });
const dir = await mkdtemp(join(tmpdir(), "mini-pi-09-"));
const exists = (path: string) => readFile(path).then(() => true, () => false);

console.log("一、不等工具，按下取消就返回");
const file = join(dir, "config.json");
const slowWrite = tool("write", async () => (await sleep(150), await writeFile(file, "{}"), { content: "已写入 config.json" }));
/** 有问题的版本：取消信号一到就给出结果，不管工具还在不在跑 */
const impatient: ExecuteTools = async (calls, tools, _emit, signal) => ({
  terminate: false,
  results: await Promise.all(calls.map(async (c) => {
    const cancelled = new Promise<string>((resolve) => signal?.addEventListener("abort", () => resolve("已取消"), { once: true }));
    const content = await Promise.race([tools[0]!.execute(c.arguments, { toolCallId: c.id, signal }).then((o) => o.content), cancelled]);
    return { role: "toolResult" as const, toolCallId: c.id, toolName: c.name, content, isError: content === "已取消" };
  })),
});
for (const [name, execute] of Object.entries({ "不等工具": impatient, "等工具结束": createExecutor() })) {
  await rm(file, { force: true });
  const start = performance.now();
  const { results } = await execute([call("write")], [slowWrite], () => {}, AbortSignal.timeout(50));
  const took = Math.round((performance.now() - start) / 10) * 10;
  const before = await exists(file);
  await sleep(200);
  console.log(`  ${name}：${took} ms 返回，告诉模型“${results[0]!.content}”；返回时文件${before ? "已存在" : "不存在"}，再过 200 ms ${(await exists(file)) ? "已存在" : "不存在"}`);
}

console.log("\n二、一次取消，穿过三层");
const log: string[] = [];
const begin = performance.now();
const note = (text: string) => log.push(`${String(Math.round((performance.now() - begin) / 10) * 10).padStart(4)} ms  ${text}`);
const inner = tool("test", async (_args, { signal }) => {
  note("子任务的工具开始");
  try {
    await sleep(5000, undefined, { signal });
  } catch (error) {
    note("子任务的工具停下");
    throw error;
  }
  return { content: "" };
});
const delegate = tool("task", async (_args, { signal }) => {
  const added = await runLoop([], [user("跑测试")], { model: fauxModel([reply(call("test")), reply("好")]).stream, system: "", tools: [inner], executeTools: createExecutor(), signal });
  const last = added.at(-1) as AssistantMessage;
  note(`子任务的循环结束：${last.stopReason}`);
  if (last.stopReason === "aborted") throw new Error("子任务被取消");
  return { content: textOf(last) };
});
const later = tool("deploy", async () => (note("部署开始"), { content: "已部署" }));
const added = await runLoop([], [user("测完就部署")], {
  model: fauxModel([reply(call("task", {}, "c1"), call("deploy", {}, "c2")), reply("好")]).stream,
  system: "",
  tools: [delegate, { ...later, mode: "sequential" }],
  executeTools: createExecutor(),
  signal: AbortSignal.timeout(100),
});
note("外层循环结束");
for (const line of log) console.log(`  ${line}`);
for (const m of added) console.log(`  ${m.role.padEnd(10)} ${m.role === "assistant" ? `[${m.stopReason}] ${m.content.map((b) => (b.type === "toolCall" ? b.name : b.text)).join("、")}` : m.content}`);

console.log("\n三、同样的场景，Pi 1.12.0 留下什么");
const faux = fauxProvider();
const models = createModels();
models.setProvider(faux.provider);
faux.setResponses([fauxAssistantMessage([fauxToolCall("write", {}), fauxToolCall("deploy", {})], { stopReason: "toolUse" }), fauxAssistantMessage("好")]);
const piTool = (name: string, execute: () => Promise<string>) => ({ name, label: name, description: name, executionMode: "sequential" as const, parameters: { type: "object", properties: {} } as any, execute: async () => ({ content: [{ type: "text" as const, text: await execute() }], details: undefined }) });
const agent = new Agent({
  initialState: { model: faux.getModel(), tools: [piTool("write", async () => (await sleep(150), "已写入")), piTool("deploy", async () => "已部署")] },
  streamFn: (model, context, options) => models.streamSimple(model, context, options),
});
const start = performance.now();
setTimeout(() => agent.abort(), 50);
await agent.prompt("写完就部署");
console.log(`  50 ms 时取消，${Math.round((performance.now() - start) / 10) * 10} ms 才结束（工具没理会取消信号）`);
for (const m of agent.state.messages) {
  if (m.role === "toolResult") console.log(`  ${m.toolName}：${m.isError ? "失败" : "成功"}，${m.content.map((b) => (b.type === "text" ? b.text : "")).join("")}`);
  if (m.role === "assistant") console.log(`  assistant [${m.stopReason}]`);
}

console.log("\n四、工具结束以后才到的进度");
const noisy = tool("bash", async (_args, { onUpdate }) => {
  onUpdate?.({ content: "50%" });
  setTimeout(() => onUpdate?.({ content: "100%" }), 20);
  return { content: "完成" };
});
const spinner = async (execute: ExecuteTools) => {
  const seen: string[] = [];
  await execute([call("bash")], [noisy], (e) => void seen.push(e.type === "tool_update" ? `进度 ${e.partial.content}` : e.type === "tool_end" ? "结束" : "开始"));
  await sleep(40);
  return seen.join(" → ");
};
const careless: ExecuteTools = async ([c], tools, emit) => {
  await emit({ type: "tool_start", toolCallId: c!.id, toolName: c!.name, args: {} });
  const output = await tools[0]!.execute({}, { toolCallId: c!.id, onUpdate: (partial) => void emit({ type: "tool_update", toolCallId: c!.id, toolName: c!.name, partial }) });
  const result = { role: "toolResult" as const, toolCallId: c!.id, toolName: c!.name, content: output.content, isError: false };
  await emit({ type: "tool_end", toolCallId: c!.id, toolName: c!.name, result });
  return { results: [result], terminate: false };
};
console.log(`  来了就发：${await spinner(careless)}`);
console.log(`  执行器　：${await spinner(createExecutor())}`);
await rm(dir, { recursive: true });

// ---- 五、取消后接着聊 ----
// LLM_BASE_URL、LLM_API_KEY 指向任意 OpenAI 兼容端点；LLM_MODELS 用逗号分隔
const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS } = process.env;
if (LLM_BASE_URL && LLM_MODELS) {
  console.log("\n五、取消后用户说“继续”，真实接口认不认");
  const spec = { type: "function", function: { name: "write", description: "写文件", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } };
  const asked: AssistantMessage = { role: "assistant", content: [call("write", { path: "a.ts" }, "call_1"), call("write", { path: "b.ts" }, "call_2")], stopReason: "toolUse" };
  const first: Message = { role: "toolResult", toolCallId: "call_1", toolName: "write", content: "已写入 a.ts", isError: false };
  const naive = [
    { role: "user", content: "写 a.ts 和 b.ts" },
    { role: "assistant", content: null, tool_calls: asked.content.map((b) => ({ id: (b as { id: string }).id, type: "function", function: { name: "write", arguments: JSON.stringify((b as { arguments: object }).arguments) } })) },
    { role: "tool", tool_call_id: "call_1", content: "已写入 a.ts" },
    { role: "user", content: "刚才写完了哪些？只回答文件名。" },
  ];
  const second: Message = { role: "toolResult", toolCallId: "call_2", toolName: "write", content: "没有执行：用户取消了", isError: true };
  const fixed = toOpenAI("", [user("写 a.ts 和 b.ts"), asked, first, second, user("刚才写完了哪些？只回答文件名。")]);
  const count = 8;
  for (const id of LLM_MODELS.split(",")) {
    for (const [name, messages] of Object.entries({ "少一条结果": naive, "每个调用都有结果": fixed })) {
      const answers = await Promise.all(Array.from({ length: count }, async (_, i) => {
        await sleep(i * 100);
        const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${LLM_API_KEY ?? ""}` },
          body: JSON.stringify({ model: id, messages, tools: [spec] }),
          signal: AbortSignal.timeout(60_000),
        });
        const body: any = await response.json().catch(() => ({}));
        const said = body.choices?.[0]?.message;
        if (!response.ok) return `HTTP ${response.status} ${String(body.error?.message).slice(0, 86)}`;
        if (said?.tool_calls) return "又去调用工具";
        return /b\.ts/.test(said?.content ?? "") ? "说 b.ts 也写完了" : "只说 a.ts";
      }));
      const tally = Map.groupBy(answers, (a) => a);
      console.log(`  ${id.split("/").at(-1)} | ${name} | ${[...tally].map(([a, list]) => `${a} ×${list.length}`).join("；")}`);
    }
  }

  console.log("\n六、真模型说到一半取消");
  const id = LLM_MODELS.split(",")[0]!;
  const controller = new AbortController();
  let cancelledAt = 0;
  const [said] = (await runLoop([], [user("从 1 数到 300，用空格隔开，不要省略")], {
    model: openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: id }),
    system: "",
    tools: [],
    signal: controller.signal,
    emit: (e) => {
      if (e.type === "message_update" && textOf(e.message).includes(" 30 ") && !cancelledAt) {
        cancelledAt = performance.now();
        controller.abort();
      }
    },
  })).slice(-1) as AssistantMessage[];
  console.log(`  ${id.split("/").at(-1)}：取消后 ${Math.round(performance.now() - cancelledAt)} ms 停下，[${said!.stopReason}]，留下“…${textOf(said!).slice(-12)}”；下次请求里带着它吗：${toOpenAI("", [said!]).length > 0}`);
}
