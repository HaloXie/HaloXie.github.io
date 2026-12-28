// 第 06 课：连接断在半路，能不能悄悄重试；哪些错误值得重试，和 Pi 的判断比。
import { isRetryableAssistantError } from "@earendil-works/pi-ai";
import { fauxModel, reply } from "../src/faux.ts";
import { runLoop, textOf } from "../src/loop.ts";
import { isTemporary, withRetry } from "../src/model/retry.ts";
import type { AssistantMessage, Message, ModelStream } from "../src/types.ts";

const failed = (errorMessage: string, ...content: string[]): AssistantMessage => ({ ...reply(...content), stopReason: "error", errorMessage });
const ask: Message = { role: "user", content: "现在是什么版本？" };
const config = { system: "", tools: [] };
/** 有问题的版本：不管吐没吐过字，失败就再来一次 */
const always = (model: ModelStream): ModelStream =>
  async function* (request, signal) {
    for (let attempt = 0; ; attempt++) {
      for await (const event of model(request, signal)) {
        if (event.type === "done" && event.message.stopReason === "error" && attempt < 3) break;
        yield event;
        if (event.type === "done") return;
      }
    }
  };
async function screen(model: ModelStream, history: Message[], prompts: Message[], before = "") {
  let shown = before;
  const added = await runLoop(history, prompts, {
    ...config,
    model,
    emit: (e) => {
      if (e.type === "message_update" && e.event.type === "text_delta") shown += e.event.delta;
    },
  });
  const last = added.at(-1) as AssistantMessage;
  console.log(`    屏幕上：${shown}   存下来：${textOf(last)} [${last.stopReason}]`);
  return added;
}

console.log("一、说到一半断线");
const script = () => fauxModel([failed("HTTP 503: busy"), failed("terminated", "现在是 1."), reply("现在是 1.4.0。")]);
console.log("  失败就重来：");
await screen(always(script().stream), [], [ask]);
console.log("  没吐过字才重来：");
const model = script();
const added = await screen(withRetry(model.stream, { baseMs: 1 }), [], [ask]);
console.log("  外层另起一条回复：");
// 失败的那条还显示着，新的回复另起一条
await screen(model.stream, added, [], `${textOf(added.at(-1) as AssistantMessage)} [失败] ｜ `);
console.log(`    第 ${model.requests.length} 次请求里的历史：${model.requests.at(-1)!.messages.map((m) => m.role).join("、")}（失败的那条由接口适配器在发送时去掉）`);

console.log("\n二、哪些错误值得重试");
const errors = [
  "HTTP 503: upstream busy",
  "HTTP 429: rate limit reached, try again in 2s",
  'HTTP 429: {"error":{"code":"insufficient_quota"}}',
  "HTTP 400: prompt is too long",
  "HTTP 401: invalid api key",
  "fetch failed: ECONNREFUSED",
  "terminated",
  "overloaded_error: Overloaded",
  "HTTP 400: request req_5031 is invalid",
];
for (const error of errors) {
  const [mine, pi] = [isTemporary(error), isRetryableAssistantError({ stopReason: "error", errorMessage: error } as any)];
  console.log(`  ${mine ? "重试  " : "不重试"} ${error}${mine === pi ? "" : "   ← Pi 相反"}`);
}
