// 第 20 课：模型干活时用户继续打字。按键字节由脚本喂进去，屏幕是内存里的虚拟终端。
import { setTimeout as sleep } from "node:timers/promises";
import { PassThrough } from "node:stream";
import { Agent as PiAgent } from "@earendil-works/pi-agent-core";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { Agent } from "../src/agent.ts";
import { createExecutor } from "../src/execute.ts";
import { call, fauxModel, reply, type FauxStep } from "../src/faux.ts";
import { textOf } from "../src/loop.ts";
import { interactive } from "../src/modes/interactive.ts";
import type { Message, Tool } from "../src/types.ts";
import { InputParser, type Key } from "../src/ui/input.ts";
import { VirtualTerminal } from "../src/ui/vt.ts";

// 界面打开期间会把 console.log 收进对话里，所以先留住原来的
const print = console.log;
const shown = (key: Key) => (key.type === "key" ? `<${key.name}>` : `${key.type === "paste" ? "粘贴" : ""}“${key.text.replaceAll("\n", "⏎")}”`);

// ---- 1. 字节怎样变成按键 ----
/** 很多教程里的写法：来一段就当一个按键 */
const naive = (chunk: Buffer) => {
  const text = chunk.toString();
  return ({ "\x1b": "<escape>", "\r": "<enter>", "\x1b[A": "<up>" })[text] ?? `“${text.replaceAll("\r", "⏎")}”`;
};
const bytes = Buffer.from;
const cases: [string, Buffer[], number][] = [
  ["↑ 被拆成两段，间隔 3 毫秒", [bytes("\x1b"), bytes("[A")], 3],
  ["↑ 被拆成两段，间隔 30 毫秒", [bytes("\x1b"), bytes("[A")], 30],
  ["“你”的 3 个字节被拆开", [bytes("你").subarray(0, 1), bytes("你").subarray(1)], 1],
  ["打得快，“好”和回车挤在一段", [bytes("好\r")], 0],
  ["只按了一下 Esc", [bytes("\x1b")], 0],
];
print("收到的字节 → 一段当一个键 | 拼装，Esc 等 10 毫秒 | 拼装，Esc 等 100 毫秒");
for (const [name, chunks, gap] of cases) {
  const results = [chunks.map(naive).join(" ")];
  for (const escapeMs of [10, 100]) {
    const keys: string[] = [];
    const parser = new InputParser((key) => void keys.push(shown(key)), { escapeMs });
    for (const chunk of chunks) {
      parser.push(chunk);
      await sleep(gap);
    }
    await sleep(130);
    results.push(keys.join(" ") || "（没认出来，丢掉）");
  }
  print(`  ${name} → ${results.join(" | ")}`);
}

// ---- 2. 界面整个跑起来 ----
const slowTool: Tool = {
  name: "run_tests",
  description: "跑测试",
  parameters: { type: "object" },
  execute: (_args, { signal }) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({ content: "3 个失败" }), 120);
      signal?.addEventListener("abort", () => (clearTimeout(timer), reject(new Error("测试被取消"))));
    }),
};
const history = (messages: Message[]) =>
  messages.map((m) => (m.role === "assistant" ? (m.stopReason === "aborted" ? "[已取消]" : m.stopReason === "toolUse" ? "[要工具]" : `“${textOf(m)}”`) : m.role === "toolResult" ? `[${m.content}]` : `用户「${m.content.replaceAll("\n", "⏎")}」`)).join(" → ");

function open(steps: FauxStep[]) {
  const model = fauxModel(steps, { delay: 2 });
  const agent = new Agent({ model: model.stream, system: "", tools: [slowTool], executeTools: createExecutor() });
  const input = new PassThrough();
  const vt = new VirtualTerminal(50, 12);
  const done = interactive(agent, { input, output: vt });
  const show = () => vt.screen.filter(Boolean).forEach((line) => print(`    |${line}`));
  return { agent, model, input, vt, show, close: () => (input.end(), done) };
}

const errorLog = ["TypeError: x is undefined", "  at login.ts:12", "  at main.ts:3"].join("\r");
print("\n粘贴三行报错，没有按回车：");
for (const [name, data] of [["没有标记", errorLog], ["有标记", `\x1b[200~${errorLog}\x1b[201~`]] as const) {
  const ui = open([reply("第一句的回答"), reply("第二句的回答"), reply("第三句的回答")]);
  ui.input.write(data);
  await sleep(150);
  const sent = ui.agent.messages.filter((m) => m.role === "user").length;
  const box = ui.vt.screen.filter(Boolean);
  print(`  ${name}：已经发出去 ${sent} 句，输入框里是 ${JSON.stringify(box.slice(box.lastIndexOf("─".repeat(50)) + 1))}`);
  await ui.close();
}

print("\n测试还在跑，用户插了一句、排了一句，又打了半句，这时的屏幕：");
{
  const ui = open([reply("我先跑测试。", call("run_tests")), reply("好的。")]);
  ui.input.write("把测试修好\r");
  await sleep(60);
  ui.input.write("只看登录模块\r");
  ui.input.write("修完再写个总结\x1b\r");
  ui.input.write("顺便");
  await sleep(30);
  ui.show();
  ui.input.write("\x1b");
  await sleep(60);
  print("  按下 Esc 以后：");
  ui.show();
  await ui.close();
}

// ---- 3. 取消时，排着的话去了哪里 ----
print("\n工具在跑，用户插了一句“只看登录模块”，然后取消，再说一句“算了，先停”：");
const orders: Record<string, (agent: Agent) => Promise<Message[]>> = {
  "不管队列      ": async (agent) => (agent.abort(), await agent.waitForIdle(), []),
  "停稳了再取    ": async (agent) => (agent.abort(), await agent.waitForIdle(), agent.takeQueued()),
  "先取走，再取消": async (agent) => {
    const taken = agent.takeQueued();
    agent.abort();
    await agent.waitForIdle();
    return taken;
  },
};
for (const phase of ["跑工具时", "说话时"]) {
  for (const [name, cancel] of Object.entries(orders)) {
    const first = phase === "跑工具时" ? reply(call("run_tests")) : reply("这是一段很长的回答。".repeat(20));
    const model = fauxModel([first, reply("收到。"), reply("收到。"), reply("收到。")], { delay: 5 });
    const agent = new Agent({ model: model.stream, system: "", tools: [slowTool], executeTools: createExecutor() });
    const running = agent.prompt("把测试修好");
    await sleep(30);
    agent.steer("只看登录模块");
    const taken = await cancel(agent);
    await running;
    const cut = agent.messages.length;
    await agent.prompt("算了，先停");
    const lost = agent.messages.slice(0, cut).some((m) => m.content === "只看登录模块");
    print(`  ${phase}，${name}：还给用户 ${taken.length} 句${lost ? "，它已经进了历史，没有得到回答" : ""}`);
    print(`      下一轮 ${history(agent.messages.slice(cut))}`);
  }
}

// ---- 4. 模型刚说完、程序还在收尾时插话 ----
print("\n在 agent_end 的监听者里插一句话（相当于正在存盘时用户按了回车）：");
{
  const model = fauxModel([reply("改完了。"), reply("好，我再看登录模块。")]);
  const agent = new Agent({ model: model.stream, system: "", tools: [] });
  let sent = false;
  agent.subscribe((event) => {
    if (event.type === "agent_end" && !sent) (sent = true), agent.steer("再看一眼登录模块");
  });
  await agent.prompt("把测试修好");
  print(`  mini-pi 的 Agent：请求模型 ${model.requests.length} 次，队列里剩 ${agent.takeQueued().length} 句`);
}
{
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([fauxAssistantMessage("改完了。"), fauxAssistantMessage("好，我再看登录模块。")]);
  let requests = 0;
  const agent = new PiAgent({ initialState: { model: faux.getModel() }, streamFn: (...args) => (requests++, models.streamSimple(...args)) });
  let sent = false;
  agent.subscribe((event) => {
    if (event.type === "agent_end" && !sent) (sent = true), agent.steer({ role: "user", content: "再看一眼登录模块", timestamp: 0 });
  });
  await agent.prompt("把测试修好");
  print(`  pi-agent-core 1.12.0 的 Agent：请求模型 ${requests} 次，队列里${agent.hasQueuedMessages() ? "还有话" : "空了"}`);
}
// 同样的取消，真 Pi 的 Agent 怎么处理队列
{
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([fauxAssistantMessage([fauxToolCall("run_tests", {})], { stopReason: "toolUse" }), fauxAssistantMessage("收到。")]);
  const agent = new PiAgent({
    initialState: {
      model: faux.getModel(),
      tools: [{ name: "run_tests", label: "", description: "", parameters: { type: "object", properties: {} } as any, execute: (_id, _args, signal) => new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("测试被取消")))) }],
    },
    streamFn: (...args) => models.streamSimple(...args),
  });
  const running = agent.prompt("把测试修好");
  await sleep(30);
  agent.steer({ role: "user", content: "只看登录模块", timestamp: 0 });
  agent.abort();
  await running;
  print(`  同一个 Agent，跑工具时取消、不动队列：历史 ${agent.state.messages.map((m) => m.role).join(" → ")}，队列里${agent.hasQueuedMessages() ? "还有话" : "空了"}`);
}
