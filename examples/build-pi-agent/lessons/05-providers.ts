// 第 05 课：同一段对话，两种接口各发什么；和真 Pi 发出的请求逐字段比；换模型时丢了什么。
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { isDeepStrictEqual } from "node:util";
import { type AssistantMessage as PiAssistant, type Message as PiMessage, type Model, normalizeContext } from "@earendil-works/pi-ai";
import { streamSimple as piAnthropic } from "@earendil-works/pi-ai/api/anthropic-messages";
import { streamSimple as piOpenAI } from "@earendil-works/pi-ai/api/openai-completions";
import { call } from "../src/faux.ts";
import { runLoop, textOf } from "../src/loop.ts";
import { anthropicModel } from "../src/model/anthropic.ts";
import { openaiModel } from "../src/model/openai.ts";
import type { Message, ModelStream, Tool, ToolSpec } from "../src/types.ts";
import "./05-served-model.ts";

const read: ToolSpec = { name: "read", description: "读一个文件", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } };
const history: Message[] = [
  { role: "user", content: "比较 a.txt 和 b.txt" },
  { role: "assistant", content: [{ type: "text", text: "两个一起读。" }, call("read", { path: "a.txt" }, "call_1"), call("read", { path: "b.txt" }, "call_2")], stopReason: "toolUse" },
  { role: "toolResult", toolCallId: "call_1", toolName: "read", content: "苹果", isError: false },
  { role: "toolResult", toolCallId: "call_2", toolName: "read", content: "找不到 b.txt", isError: true },
];

// 本地服务只记下请求，然后回一个 400，两边都不会再往下走
let captured: any;
const server = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  captured = JSON.parse(body);
  response.writeHead(400, { "content-type": "application/json" }).end('{"error":{"message":"只收不答"}}');
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
async function mine(model: ModelStream) {
  for await (const _ of model({ system: "你是编程助手。", messages: history, tools: [read] })) void _;
  return captured;
}

console.log("一、同一段对话，两种接口各发什么");
const openai = await mine(openaiModel({ baseUrl: `${origin}/v1`, apiKey: "x", model: "m" }));
const anthropic = await mine(anthropicModel({ baseUrl: `${origin}/v1`, apiKey: "x", model: "m" }));
for (const [name, body] of Object.entries({ "OpenAI Chat Completions": openai, "Anthropic Messages": anthropic })) {
  console.log(`  ${name}`);
  if (body.system) console.log(`    system 字段：${JSON.stringify(body.system)}`);
  for (const message of body.messages) console.log(`    ${JSON.stringify(message)}`);
}

console.log("\n二、和 Pi 1.12.0 发出的请求比");
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const piModel = (api: string, id = "m") =>
  ({ id, name: id, api, provider: "demo", baseUrl: api === "anthropic-messages" ? origin : `${origin}/v1`, reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200_000, maxTokens: 8_000 }) as unknown as Model<any>;
const toPi = (message: Message, model: Model<any>): PiMessage => {
  if (message.role === "user") return { ...message, timestamp: 0 };
  if (message.role === "toolResult") return { ...message, content: [{ type: "text", text: message.content }], details: undefined, timestamp: 0 };
  return { ...message, api: model.api, provider: model.provider, model: model.id, usage, timestamp: 0 } as PiAssistant;
};
async function pi(model: Model<any>, messages: PiMessage[]) {
  const context = normalizeContext({ messages: [{ role: "system", content: "你是编程助手。", toolsAdded: [read], timestamp: 0 } as PiMessage, ...messages] });
  const options = { apiKey: "x", cacheRetention: "none" } as const;
  await (model.api === "anthropic-messages" ? piAnthropic(model, context, options) : piOpenAI(model, context, options)).result();
  return captured;
}
for (const [api, body] of [["openai-completions", openai], ["anthropic-messages", anthropic]] as const) {
  const model = piModel(api);
  const theirs = await pi(model, history.map((m) => toPi(m, model)));
  const same = theirs.messages.filter((m: unknown, i: number) => isDeepStrictEqual(m, body.messages[i])).length;
  console.log(`  ${api}：${theirs.messages.length} 条消息，相同 ${same} 条`);
  theirs.messages.forEach((m: unknown, i: number) => {
    if (!isDeepStrictEqual(m, body.messages[i])) console.log(`    Pi：${JSON.stringify(m)}`);
  });
}

console.log("\n三、换模型续聊，Pi 会丢掉什么");
const model = piModel("anthropic-messages", "model-a");
const other = piModel("anthropic-messages", "model-b");
const longId = `call_${"x".repeat(70)}`;
const thinking: PiMessage[] = [
  { role: "user", content: "a.txt 里是什么？", timestamp: 0 },
  { role: "assistant", content: [{ type: "thinking", thinking: "用户要看文件，先读。", thinkingSignature: "签名" }, { type: "toolCall", id: `${longId}|1`, name: "read", arguments: { path: "a.txt" } }, { type: "toolCall", id: `${longId}|2`, name: "read", arguments: { path: "b.txt" } }], api: model.api, provider: model.provider, model: model.id, usage, stopReason: "toolUse", timestamp: 0 },
  { role: "toolResult", toolCallId: `${longId}|1`, toolName: "read", content: [{ type: "text", text: "苹果" }], isError: false, timestamp: 0 },
  { role: "toolResult", toolCallId: `${longId}|2`, toolName: "read", content: [{ type: "text", text: "香蕉" }], isError: false, timestamp: 0 },
];
for (const [name, target] of Object.entries({ "还是原来的模型": model, "换成另一个模型": other })) {
  const reply = (await pi(target, thinking)).messages.find((m: any) => m.role === "assistant").content;
  const ids = reply.filter((b: any) => b.type === "tool_use").map((b: any) => b.id);
  console.log(`  ${name}：回复里的块 ${reply.map((b: any) => b.type).join("、")}；两个调用的 id ${new Set(ids).size === 2 ? "不同" : "变成了同一个"}（长 ${ids[0].length}）`);
}
server.close();
server.closeAllConnections();

// ---- 四、真实模型接力 ----
// LLM_BASE_URL、LLM_API_KEY 指向任意 OpenAI 兼容端点；LLM_MODELS 用逗号分隔
const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS } = process.env;
if (LLM_BASE_URL && LLM_MODELS) {
  console.log("\n四、同一份历史，几个模型接力");
  const files: Record<string, string> = { "a.txt": "苹果 3 个", "b.txt": "香蕉 5 个", "c.txt": "橘子 7 个" };
  const tool: Tool = { ...read, execute: async ({ path }) => ({ content: files[path] ?? `找不到 ${path}` }) };
  const messages: Message[] = [];
  const asks = ["同时读 a.txt 和 b.txt，水果一共几个？", "再读 c.txt，三个文件加起来几个？", "不要再读文件：最多的是哪种水果，几个？"];
  for (const [i, id] of LLM_MODELS.split(",").entries()) {
    let pieces = 0;
    const added = await runLoop(messages, [{ role: "user", content: asks[i % asks.length]! }], {
      model: openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: id }),
      system: "用一句中文回答。",
      tools: [tool],
      signal: AbortSignal.timeout(60_000),
      emit: (event) => void (event.type === "message_update" && event.event.type === "toolcall_delta" && pieces++),
    });
    messages.push(...added);
    const calls = added.flatMap((m) => (m.role === "assistant" ? m.content.flatMap((b) => (b.type === "toolCall" ? [b.id] : [])) : []));
    const last = added.at(-1)!;
    console.log(`  ${id.split("/").at(-1)}：调用 ${calls.length} 次${calls[0] ? `，id 形如 ${calls[0].slice(0, 8)}…（长 ${calls[0].length}），参数分 ${pieces} 段到` : ""}；${last.role === "assistant" ? `${textOf(last)}${last.errorMessage ?? ""}` : ""}`);
  }
}
