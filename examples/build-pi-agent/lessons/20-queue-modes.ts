// 第 20 课：排了三句话，一次全送进去，还是一句一句送？接真实模型。
// LLM_BASE_URL、LLM_API_KEY 指向任意 OpenAI 兼容端点；LLM_MODELS 用逗号分隔；第一个参数是每组次数
import { Agent } from "../src/agent.ts";
import { textOf } from "../src/loop.ts";
import { openaiModel } from "../src/model/openai.ts";
import type { Message } from "../src/types.ts";

const { LLM_BASE_URL: baseUrl, LLM_API_KEY: apiKey, LLM_MODELS } = process.env;
if (!baseUrl || !LLM_MODELS) throw new Error("需要 LLM_BASE_URL 和 LLM_MODELS");
const runs = Number(process.argv[2] ?? 10);
const system = "你是编程助手。回答简短。";
const start = `配置如下：
port: 7431
timeout: 95
region: tokyo-3
先别做别的，只回复“看到了”。`;
const asks = ["端口是多少？", "超时设成了多少秒？", "部署在哪个区域？"];
const facts = ["7431", "95", "tokyo-3"];

// 网关可能把请求转给别的模型，所以记下响应里的 model 字段，不拿请求名当结果
const realFetch = globalThis.fetch;
let served: Promise<string[]>[] = [];
globalThis.fetch = async (...args) => {
  const response = await realFetch(...args);
  served.push(response.clone().text().then((body) => body.split("\n").filter((line) => line.startsWith("data:") && line.includes("{")).map((line) => JSON.parse(line.slice(5)).model).filter(Boolean)));
  return response;
};

async function once(model: string, together: boolean) {
  const agent = new Agent({ model: openaiModel({ baseUrl: baseUrl!, apiKey, model }), system, tools: [] });
  await agent.prompt(start);
  const before = agent.messages.length;
  const users = asks.map((content): Message => ({ role: "user", content }));
  if (together) await agent.prompt(users);
  else {
    for (const message of users.slice(1)) agent.followUp(message);
    await agent.prompt(users[0]!);
  }
  const replies = agent.messages.slice(before).filter((m) => m.role === "assistant");
  const failed = replies.find((m) => m.stopReason === "error");
  if (failed) throw new Error(failed.errorMessage);
  const said = replies.map(textOf).join("\n");
  return { answered: facts.map((fact) => said.includes(fact)), requests: replies.length, input: replies.reduce((sum, m) => sum + (m.usage?.input ?? 0), 0) };
}

const jobs = LLM_MODELS.split(",").flatMap((model) => [true, false].map((together) => ({ model, together })));
for (const { model, together } of jobs) {
  const results: Awaited<ReturnType<typeof once>>[] = [];
  let left = runs;
  served = [];
  await Promise.all(Array.from({ length: 4 }, async () => { while (left-- > 0) results.push(await once(model, together)); }));
  const each = facts.map((_, i) => results.filter((r) => r.answered[i]).length);
  const inputs = results.map((r) => r.input).sort((a, b) => a - b);
  const answeredBy = [...new Set((await Promise.all(served)).flat())].join("、") || "响应里没有 model 字段";
  console.log(`请求 ${model.split("/").at(-1)}，响应 model：${answeredBy} | ${together ? "三句一起" : "一句一句"} | 三问都答 ${results.filter((r) => r.answered.every(Boolean)).length}/${runs} | 各问被答到 ${each.join("、")} | 请求 ${results[0]!.requests} 次 | 输入 token 中位数 ${inputs[Math.floor(runs / 2)]}`);
}
