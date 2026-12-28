// 第 03 课：一轮对话发出哪些事件；监听者慢了怎么办；和真 Pi 的顺序逐条比。
import { Agent } from "@earendil-works/pi-agent-core";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { call, fauxModel, reply } from "../src/faux.ts";
import { runLoop } from "../src/loop.ts";
import type { AgentEvent, Emit, Message, Tool } from "../src/types.ts";

const list: Tool = { name: "list", description: "列出文件", parameters: { type: "object" }, execute: async () => ({ content: "a.ts b.ts" }) };
const script = () => fauxModel([reply("我看一下。", call("list")), reply("有两个文件。")]).stream;
const ask: Message = { role: "user", content: "有哪些文件？" };
const run = (emit: Emit) => runLoop([], [ask], { model: script(), system: "", tools: [list], emit });
const label = (e: AgentEvent) => ("message" in e && e.type.startsWith("message") ? `${e.type}:${e.message.role}` : e.type);
/** 连续重复的 message_update 合成一条 */
const compact = (names: string[]) => names.filter((name, i) => !(name.startsWith("message_update") && names[i - 1] === name));

const mine: string[] = [];
await run((e) => void mine.push(label(e)));

const faux = fauxProvider();
const models = createModels();
models.setProvider(faux.provider);
faux.setResponses([
  fauxAssistantMessage([fauxText("我看一下。"), fauxToolCall("list", {})], { stopReason: "toolUse" }),
  fauxAssistantMessage("有两个文件。"),
]);
const agent = new Agent({
  initialState: {
    model: faux.getModel(),
    tools: [{ name: "list", label: "list", description: "列出文件", parameters: { type: "object", properties: {} } as any, execute: async () => ({ content: [{ type: "text", text: "a.ts b.ts" }], details: undefined }) }],
  },
  streamFn: (model, context, options) => models.streamSimple(model, context, options),
});
const pi: string[] = [];
agent.subscribe((e) => void pi.push("message" in e && e.type.startsWith("message") ? `${e.type}:${e.message.role}` : e.type.replace("tool_execution", "tool")));
await agent.prompt("有哪些文件？");

const [a, b] = [compact(mine), compact(pi)];
console.log("mini-pi".padEnd(30), "Pi 1.12.0");
for (let i = 0; i < Math.max(a.length, b.length); i++) console.log((a[i] ?? "—").padEnd(30), b[i] ?? "—", a[i] === b[i] ? "" : "  ← 不同");

console.log("\n存档要 20 毫秒一条，程序在 agent_end 后立刻退出：");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
for (const waits of [false, true]) {
  const disk: string[] = [];
  const save = async (e: AgentEvent) => {
    if (e.type !== "message_end") return;
    await sleep(20);
    disk.push(e.message.role);
  };
  await run(waits ? save : (e) => void save(e));
  console.log(`  ${waits ? "循环等监听者" : "发完就不管  "}：退出时存下 ${disk.length} 条`);
}

console.log("\n界面每收到一段就花 5 毫秒重画，一段 4 个字符，回答 400 个字符：");
for (const waits of [false, true]) {
  const start = performance.now();
  let drawn = 0;
  const draw = async (e: AgentEvent) => {
    if (e.type !== "message_update") return;
    await sleep(5);
    drawn++;
  };
  await runLoop([], [ask], { model: fauxModel([reply("字".repeat(400))]).stream, system: "", tools: [], emit: waits ? draw : (e) => void draw(e) });
  console.log(`  ${waits ? "等界面" : "不等  "}：循环用了 ${Math.round(performance.now() - start)} 毫秒，结束时画了 ${drawn} 次`);
}

// 限速，让消息真的一段段到。每次更新都把收到的消息收起来，跑完再看有没有变
const slow = fauxProvider({ tokensPerSecond: 200, tokenSize: { min: 1, max: 1 } });
models.setProvider(slow.provider);
slow.setResponses([fauxAssistantMessage("一二三四五六七八九十".repeat(6))]);
const held: { then: string; message: unknown }[] = [];
const watcher = new Agent({ initialState: { model: slow.getModel() }, streamFn: (model, context, options) => models.streamSimple(model, context, options) });
watcher.subscribe((e) => {
  if (e.type === "message_update") held.push({ then: JSON.stringify(e.message), message: e.message });
});
await watcher.prompt("数数");
console.log(`\n真 Pi：收着 ${held.length} 份 message_update 里的消息，跑完再看，${held.filter((h) => h.then !== JSON.stringify(h.message)).length} 份内容变了`);
