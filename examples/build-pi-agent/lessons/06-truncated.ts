// 第 06 课：把输出上限调小，看截断后的参数长什么样；拒绝之后模型会怎么做。
// LLM_BASE_URL、LLM_API_KEY 指向任意 OpenAI 兼容端点；LLM_MODELS 写成 模型=上限，用逗号分隔
import { parseToolCallArguments, type ToolCall, validateToolArguments } from "@earendil-works/pi-ai";
import { createExecutor } from "../src/execute.ts";
import { runLoop, textOf, toolCallsOf } from "../src/loop.ts";
import { openaiModel } from "../src/model/openai.ts";
import { parsePartialJson } from "../src/model/partial-json.ts";
import type { AssistantMessage, Message, ModelStream, Tool } from "../src/types.ts";
import { validate } from "../src/validate.ts";
import "./05-served-model.ts";

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS } = process.env;
if (!LLM_BASE_URL || !LLM_MODELS) throw new Error("本课要接真实模型：请设置 LLM_BASE_URL 和 LLM_MODELS");
const [part = "both", count = "20"] = process.argv.slice(2);
const targets = LLM_MODELS.split(",").map((item) => {
  const [id = "", limit] = item.split("=");
  return { id, label: id.split("/").at(-1)!, limit: Number(limit ?? 400) };
});
async function times<T>(n: number, run: () => Promise<T>): Promise<T[]> {
  const results: T[] = [];
  let left = n;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (left-- > 0) results.push(await run());
  }));
  return results;
}
const files = new Map<string, string>();
const spec = (properties: Tool["parameters"]["properties"]) => ({ type: "object" as const, properties, required: Object.keys(properties!) });
const text = { type: "string" as const };
const write: Tool = {
  name: "write",
  description: "写一个文件，已存在就覆盖",
  parameters: spec({ path: text, content: text }),
  execute: async ({ path, content }) => (files.set(path, content), { content: `已写入 ${path}` }),
};

// ---- 一、截断后收到的参数 ----
const ask = "在同一条回复里用 write 写三个文件：src/config.ts、src/server.ts、src/log.ts。每个 20 行左右，最后一行必须是 // END";
type Kind = "坏 JSON" | "JSON 完好，内容缺了结尾" | "完整";
async function sample(id: string, limit: number) {
  const raw = new Map<number, string>();
  let message: AssistantMessage | undefined;
  for await (const event of openaiModel({ baseUrl: LLM_BASE_URL!, apiKey: LLM_API_KEY, model: id, maxTokens: limit })({ system: "", messages: [{ role: "user", content: ask }], tools: [write] }, AbortSignal.timeout(60_000))) {
    if (event.type === "toolcall_delta") raw.set(event.index, (raw.get(event.index) ?? "") + event.delta);
    if (event.type === "done") message = event.message;
  }
  const calls = [...raw.values()].map((json) => {
    const strict = parseToolCallArguments(json);
    const kind: Kind = strict.argumentsError ? "坏 JSON" : String(strict.arguments.content).trimEnd().endsWith("// END") ? "完整" : "JSON 完好，内容缺了结尾";
    let piAccepts = true;
    try {
      validateToolArguments(write, { type: "toolCall", id: "1", name: "write", ...strict } as ToolCall);
    } catch {
      piAccepts = false;
    }
    return { json, kind, repaired: validate(write.parameters, parsePartialJson(json)).length === 0, piAccepts };
  });
  return { stop: message!.stopReason, error: message!.errorMessage, calls };
}
if (part !== "loop") {
  for (const { id, label, limit } of targets) {
    const all = await times(Number(count), () => sample(id, limit));
    const cut = all.filter((s) => s.stop === "length");
    const last = cut.flatMap((s) => s.calls.slice(-1));
    const tally = (kind: Kind) => last.filter((c) => c.kind === kind);
    console.log(`${label}，上限 ${limit}：${all.length} 次里截断 ${cut.length} 次，其中 ${cut.length - last.length} 次还没开始写工具调用${all.some((s) => s.stop === "error") ? `；出错 ${all.filter((s) => s.stop === "error").length} 次` : ""}`);
    for (const kind of ["坏 JSON", "JSON 完好，内容缺了结尾", "完整"] as const) {
      const group = tally(kind);
      console.log(`  最后一个调用 ${kind}：${group.length}，修补后通过校验 ${group.filter((c) => c.repaired).length}，按 Pi 的规则单独检查能通过 ${group.filter((c) => c.piAccepts).length}`);
    }
    const before = cut.flatMap((s) => s.calls.slice(0, -1));
    console.log(`  它前面的调用：${before.length} 个，完整 ${before.filter((c) => c.kind === "完整").length} 个`);
    const example = tally("JSON 完好，内容缺了结尾")[0];
    if (example) console.log(`  例子的结尾：…${example.json.slice(-70)}`);
  }
}

// ---- 二、拒绝之后：同一个上限，模型怎么把大文件写完 ----
const append: Tool = {
  name: "append",
  description: "在文件末尾追加内容",
  parameters: spec({ path: text, content: text }),
  execute: async ({ path, content }) => (files.set(path, (files.get(path) ?? "") + content), { content: `已追加到 ${path}` }),
};
const MAX_TURNS = 10;
const short = "没有执行：回复写到了长度上限，参数可能不完整。请重新发起完整的调用。";
const split = "没有执行：回复写到了长度上限，参数可能不完整。同样长的调用还会被截断：先用 write 只写开头 10 行，再用 append 每次加 10 行。";
/** Pi 1.12.0 的做法：参数不是完整的 JSON，历史里就只留空对象 */
const dropPartial = (model: ModelStream): ModelStream =>
  async function* (request, signal) {
    const raw = new Map<number, string>();
    for await (const event of model(request, signal)) {
      if (event.type === "toolcall_delta") raw.set(event.index, (raw.get(event.index) ?? "") + event.delta);
      if (event.type === "done") for (const [index, json] of raw) (event.message.content[index] as { arguments: unknown }).arguments = parseToolCallArguments(json).arguments;
      yield event;
    }
  };
const variants = [
  { name: "历史留空参数，只说重发", reason: short, partial: false },
  { name: "历史留空参数，说明拆小", reason: split, partial: false },
  { name: "历史留半截参数，只说重发", reason: short, partial: true },
  { name: "历史留半截参数，说明拆小", reason: split, partial: true },
];
if (part !== "cut") {
  for (const { id, label, limit } of targets) {
    const base = openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: id, maxTokens: limit });
    for (const { name, reason, partial } of variants) {
      const runs = await times(Number(count), async () => {
        const path = `src/${crypto.randomUUID()}.ts`;
        const goal: Message = { role: "user", content: `写 ${path}：一个约 50 行的内存版 LRU 缓存类，带 get、set、delete、clear 和 size，最后一行必须是 // END。写完说“好了”。` };
        const added = await runLoop([], [goal], {
          model: partial ? base : dropPartial(base),
          system: "用工具写文件，不要在回复里贴代码。",
          tools: [write, append],
          executeTools: createExecutor(),
          signal: AbortSignal.timeout(90_000),
          // 只换掉截断时的那句话，别的不变
          transformContext: (messages) => messages.map((m) => (m.role === "toolResult" && m.content.includes("长度上限") ? { ...m, content: reason } : m)),
          shouldStop: (messages) => messages.filter((m) => m.role === "assistant").length >= MAX_TURNS,
        });
        const replies = added.filter((m) => m.role === "assistant");
        const empty = replies.filter((m) => m.stopReason !== "length" && toolCallsOf(m).some((c) => Object.keys(c.arguments).length === 0)).length;
        return { done: files.get(path)?.trimEnd().endsWith("// END") ?? false, claims: textOf(replies.at(-1)!).includes("好了"), turns: replies.length, empty, output: replies.reduce((sum, m) => sum + (m.usage?.output ?? 0), 0) };
      });
      const howMany = (pick: (r: (typeof runs)[number]) => boolean) => runs.filter(pick).length;
      const middle = (key: "turns" | "output") => runs.map((r) => r[key]).sort((a, b) => a - b)[runs.length >> 1];
      console.log(`${label}，上限 ${limit}，${name}：写完 ${howMany((r) => r.done)}/${runs.length}，没写完却说“好了” ${howMany((r) => !r.done && r.claims)}，发出过空参数调用 ${howMany((r) => r.empty > 0)}，轮数中位数 ${middle("turns")}，输出 token 中位数 ${middle("output")}`);
    }
  }
}
