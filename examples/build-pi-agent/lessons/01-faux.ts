// 第 01 课：先写假模型。同一段循环，分别接会抛错的模型和守约定的模型。
import { call, fauxModel, reply } from "../src/faux.ts";
import { runLoop, textOf } from "../src/loop.ts";
import type { AssistantMessage, LoopConfig, Message, ModelStream, Tool } from "../src/types.ts";

const readFile: Tool = {
  name: "read",
  description: "读取一个文件",
  parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  execute: async ({ path }) => {
    if (path !== "package.json") throw new Error(`找不到 ${path}`);
    return { content: '{ "name": "demo", "version": "1.4.0" }' };
  },
};
const base = { system: "你是编程助手。", tools: [readFile] } satisfies Partial<LoopConfig>;
const ask: Message = { role: "user", content: "这个项目现在是什么版本？" };
const show = (messages: Message[]) => {
  for (const m of messages) {
    if (m.role === "assistant") {
      const calls = m.content.flatMap((b) => (b.type === "toolCall" ? [`${b.name}(${JSON.stringify(b.arguments)})`] : []));
      console.log(`  assistant  ${[textOf(m), ...calls].filter(Boolean).join(" ")}  [${m.stopReason}${m.errorMessage ? `: ${m.errorMessage}` : ""}]`);
    } else console.log(`  ${m.role.padEnd(10)} ${m.content}${m.role === "toolResult" && m.isError ? "  [失败]" : ""}`);
  }
};

console.log("一、按脚本走：先读错文件，再读对");
const model = fauxModel([
  reply(call("read", { path: "package.jsn" })),
  // 函数形式的一步：确认模型真的看到了错误，才往下走
  ({ messages }) => {
    const last = messages.at(-1);
    if (last?.role !== "toolResult" || !last.isError) throw new Error("错误没有传给模型");
    return reply(call("read", { path: "package.json" }));
  },
  reply("现在是 1.4.0。"),
]);
show(await runLoop([], [ask], { ...base, model: model.stream }));
console.log(`  请求了 ${model.requests.length} 次，每次带的消息数：${model.requests.map((r) => r.messages.length).join("、")}`);

console.log("\n二、连接在半路断开，模型函数直接抛错");
const half: AssistantMessage = { role: "assistant", content: [{ type: "text", text: "现在是 1." }], stopReason: "stop" };
const throwing: ModelStream = async function* () {
  yield { type: "start", partial: half };
  throw new Error("ECONNRESET");
};
const saved: Message[] = [];
try {
  saved.push(...(await runLoop([], [ask], { ...base, model: throwing })));
} catch (error) {
  console.log(`  循环也跟着抛错：${(error as Error).message}；存下来的消息：${saved.length} 条`);
}

console.log("\n三、同样断开，守约定：以 done 收尾");
const polite: ModelStream = async function* (request, signal) {
  let partial = half;
  try {
    for await (const event of throwing(request, signal)) {
      if (event.type !== "done") partial = event.partial;
      yield event;
    }
  } catch (error) {
    yield { type: "done", message: { ...partial, stopReason: "error", errorMessage: (error as Error).message } };
  }
};
show(await runLoop([], [ask], { ...base, model: polite }));

console.log("\n四、假模型记下请求时，不拷贝会怎样");
const live: Message[][] = [];
const script = fauxModel([reply(call("read", { path: "a" })), reply(call("read", { path: "package.json" })), reply("1.4.0")]);
await runLoop([], [ask], { ...base, model: (request, signal) => (live.push(request.messages), script.stream(request, signal)) });
console.log(`  存引用：${live.map((m) => m.length).join("、")}`);
console.log(`  存拷贝：${script.requests.map((r) => r.messages.length).join("、")}`);
