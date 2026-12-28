// 第 16 课：缓存命中之后还会怎么丢。一、停太久，Pi 什么时候肯花钱续；二、中途换模型，要重算多少。
// 第二节要真模型：LLM_BASE_URL、LLM_API_KEY、LLM_MODELS=甲,乙。
// LLM_PRICES 可选，每百万 token 的“输入/命中”美元单价，和模型一一对应，如 3/0.15,1.5/0.075。参数是每组会话数，默认 4。
import { randomUUID } from "node:crypto";
import { type CacheWarmingPhase, evaluateCacheWarming } from "@earendil-works/pi-ai";
import { ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import { buildSystemPrompt } from "../src/context/system-prompt.ts";
import { toOpenAI } from "../src/model/openai.ts";
import type { Message } from "../src/types.ts";

console.log("一、Pi 1.12.0：输入至少多长，才值得花钱续一次缓存");
for (const id of ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"] as const) {
  const model = ANTHROPIC_MODELS[id];
  const from = (phase: CacheWarmingPhase) => {
    for (let tokens = 1000; tokens <= model.contextWindow; tokens += 1000) {
      if (evaluateCacheWarming(model, tokens, phase).action === "warm") return `${tokens / 1000}k`;
    }
    return "窗口装满也不续";
  };
  console.log(`  ${id} | 任务还在跑 ${from("streaming")} | 停下来等你 ${from("idle")}`);
}

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS, LLM_PRICES } = process.env;
if (!LLM_BASE_URL || !LLM_MODELS) process.exit();
const names = LLM_MODELS.split(",");
if (names.length !== 2) throw new Error("LLM_MODELS 要正好两个模型");
const prices = LLM_PRICES?.split(",").map((pair) => pair.split("/").map(Number));
const times = Number(process.argv[2] ?? 4);

// 3 个问题，每个问题读 3 个文件再回答，一共 12 次请求。历史是写好的，各组发出去的内容一样，只有模型不同
const project = Array.from({ length: 150 }, (_, i) => `- 约定 ${i + 1}：模块 m${i} 的接口改动要同时更新 docs/m${i}.md 和它的测试。`).join("\n");
const read = { name: "read", description: "读取文件", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } };
const history: Message[] = [];
const requests: number[] = []; // 每次请求带上历史的前几条
for (let q = 1; q <= 3; q++) {
  history.push({ role: "user", content: `第 ${q} 个问题：读 m${q}a.ts、m${q}b.ts、m${q}c.ts，说说它们做什么。` });
  for (const part of ["a", "b", "c"]) {
    requests.push(history.length);
    const [id, path] = [`call_${q}${part}`, `m${q}${part}.ts`];
    history.push({ role: "assistant", content: [{ type: "toolCall", id, name: "read", arguments: { path } }], stopReason: "toolUse" });
    history.push({ role: "toolResult", toolCallId: id, toolName: "read", isError: false, content: Array.from({ length: 40 }, (_, i) => `export const ${part}${q}_${i} = (x: number) => x * ${i} + ${q};`).join("\n") });
  }
  requests.push(history.length);
  history.push({ role: "assistant", content: [{ type: "text", text: "三个文件都是一组小的换算函数，互相没有依赖。" }], stopReason: "stop" });
}

// 每个字是一次请求，空格隔开三个问题
const plans = { 一直用甲: "甲甲甲甲 甲甲甲甲 甲甲甲甲", 新提问时换: "甲甲甲甲 乙乙乙乙 甲甲甲甲", 每个问题中途都换: "甲甲乙乙 甲甲乙乙 甲甲乙乙", 中途只换一次: "甲甲乙乙 乙乙乙乙 乙乙乙乙" };
const base = await buildSystemPrompt({ cwd: "/work/shop", tools: [], contextFiles: [{ path: "/work/shop/AGENTS.md", content: project }] });

async function session(plan: string) {
  const system = `会话 ${randomUUID()}\n${base}`; // 免得命中别的会话留下的缓存
  const rows: { who: number; input: number; cached: number }[] = [];
  for (const [i, who] of [...plan.replaceAll(" ", "")].map((c) => "甲乙".indexOf(c)).entries()) {
    const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${LLM_API_KEY ?? ""}` },
      body: JSON.stringify({ model: names[who], messages: toOpenAI(system, history.slice(0, requests[i])), tools: [{ type: "function", function: read }], max_completion_tokens: 200 }),
      signal: AbortSignal.timeout(60_000),
    });
    const { usage, error } = (await response.json()) as any;
    if (!usage) throw new Error(JSON.stringify(error).slice(0, 200));
    rows.push({ who, input: usage.prompt_tokens, cached: usage.prompt_tokens_details?.cached_tokens ?? 0 });
  }
  return rows;
}

console.log(`\n二、同一段 12 次请求的任务，换模型的时机不同。每组 ${times} 个会话`);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
for (const [label, plan] of Object.entries(plans)) {
  const sessions: Awaited<ReturnType<typeof session>>[] = [];
  for (let i = 0; i < times; i += 4) sessions.push(...(await Promise.all(Array.from({ length: Math.min(4, times - i) }, () => session(plan)))));
  console.log(`  ${label}  ${plan}`);
  for (const rows of sessions) {
    const input = sum(rows.map((r) => r.input));
    const missed = sum(rows.map((r) => r.input - r.cached));
    const cost = prices && sum(rows.map((r) => ((r.input - r.cached) * prices[r.who][0] + r.cached * prices[r.who][1]) / 1e6));
    console.log(`    输入 ${input}，没命中 ${missed}${cost === undefined ? "" : `，输入费 $${cost.toFixed(4)}`} | 每次命中 ${rows.map((r) => r.cached).join(" ")}`);
  }
}
