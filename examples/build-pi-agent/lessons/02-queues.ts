// 第 02 课：工具还在跑，用户又说了一句。插话和排队分别落在哪里。
import { call, fauxModel, reply } from "../src/faux.ts";
import { runLoop } from "../src/loop.ts";
import type { Message, Tool } from "../src/types.ts";

const user = (content: string): Message => ({ role: "user", content });
const shape = (messages: Message[]) =>
  messages.map((m) => (m.role === "assistant" ? (m.stopReason === "toolUse" ? "要工具" : "回答") : m.role === "toolResult" ? "结果" : `「${m.content}」`)).join(" → ");

async function run(kind: "steer" | "followUp") {
  const queue: Message[] = [];
  const runTests: Tool = {
    name: "run_tests",
    description: "跑测试",
    parameters: { type: "object" },
    execute: async () => {
      // 用户在第一次测试跑到一半时打字
      if (model.requests.length === 1) queue.push(user("只看登录模块"));
      return { content: "3 个失败" };
    },
  };
  const model = fauxModel([reply(call("run_tests")), reply(call("run_tests")), reply("修好了。"), reply("登录模块没有失败。")]);
  const drain = () => queue.splice(0, 1);
  const added = await runLoop([], [user("把测试修好")], {
    model: model.stream,
    system: "",
    tools: [runTests],
    ...(kind === "steer" ? { getSteering: drain } : { getFollowUp: drain }),
  });
  console.log(`${kind === "steer" ? "插话" : "排队"}：${shape(added)}`);
  console.log(`  模型第 ${model.requests.findIndex((r) => r.messages.some((m) => m.content === "只看登录模块")) + 1} 次被请求时看到这句话，共请求 ${model.requests.length} 次`);
}
await run("steer");
await run("followUp");

// ---- 不排队，收到就塞进历史：真实接口认不认？ ----
// LLM_BASE_URL、LLM_API_KEY 指向任意 OpenAI 兼容端点；LLM_MODELS 用逗号分隔
const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS } = process.env;
if (LLM_BASE_URL && LLM_MODELS) {
  const toolCall = { id: "call_1", type: "function", function: { name: "run_tests", arguments: "{}" } };
  const assistant = { role: "assistant", content: null, tool_calls: [toolCall] };
  const result = { role: "tool", tool_call_id: "call_1", content: "3 个失败：login、cart、search" };
  const ask = { role: "user", content: "把测试修好。先告诉我有几个失败。" };
  const extra = { role: "user", content: "只看登录模块" };
  const orders = {
    "结果之后插入": [ask, assistant, result, extra],
    "夹在调用和结果之间": [ask, assistant, extra, result],
    "结果还没回来就发": [ask, assistant, extra],
  };
  for (const model of LLM_MODELS.split(",")) {
    for (const [name, messages] of Object.entries(orders)) {
      const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${LLM_API_KEY ?? ""}` },
        body: JSON.stringify({ model, messages, tools: [{ type: "function", function: { name: "run_tests", description: "跑测试", parameters: { type: "object", properties: {} } } }] }),
        signal: AbortSignal.timeout(60_000),
      });
      const body: any = await response.json().catch(() => ({}));
      const said = body.choices?.[0]?.message;
      const summary = body.error?.message ?? (said?.tool_calls ? `又要工具 ${said.tool_calls[0].function.name}` : said?.content) ?? "";
      console.log(`${model} | ${name} | HTTP ${response.status} | ${String(summary).replace(/\s+/g, " ").slice(0, 170)}`);
    }
  }
}
