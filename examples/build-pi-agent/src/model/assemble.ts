// 两家接口共用的后半段：把一段段增量拼成消息，发出事件，不管出什么事都以 done 收尾。
import type { AssistantMessage, StopReason, StreamEvent, Usage } from "../types.ts";
import { parsePartialJson } from "./partial-json.ts";

export type Delta =
  | { type: "text"; text: string }
  /** key 用来认出同一个调用的后续片段；id 和 name 只在第一段出现 */
  | { type: "call"; key: number; id?: string; name?: string; json: string }
  | { type: "stop"; reason: StopReason; error?: string }
  | { type: "usage"; usage: Partial<Usage> };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export async function* assemble(deltas: AsyncIterable<Delta>, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
  const message: AssistantMessage = { role: "assistant", content: [], stopReason: "stop" };
  const calls = new Map<number, { index: number; json: string; parseAt: number }>();
  let stopped = false;
  const snapshot = () => structuredClone(message);
  /** 收完后严格解析。正常结束却解析不了，就留空对象，绝不拿猜出来的参数去执行 */
  const finalize = () => {
    let broken: string | undefined;
    for (const { index, json } of calls.values()) {
      const call = message.content[index]!;
      if (call.type !== "toolCall") continue;
      try {
        const args: unknown = JSON.parse(json.trim() || "{}");
        if (!isObject(args)) throw new Error("参数不是对象");
        call.arguments = args;
      } catch (error) {
        // 截断的调用不会执行，留下半截参数：历史里若是空对象，模型会跟着发空参数的调用
        const args = message.stopReason === "length" ? parsePartialJson(json) : {};
        call.arguments = isObject(args) ? args : {};
        broken ??= `${call.name} 的参数不是合法 JSON：${(error as Error).message}`;
      }
    }
    return broken;
  };

  try {
    yield { type: "start", partial: snapshot() };
    for await (const delta of deltas) {
      if (delta.type === "usage") message.usage = { input: 0, output: 0, ...message.usage, ...delta.usage };
      else if (delta.type === "stop") {
        stopped = true;
        message.stopReason = delta.reason;
        if (delta.error) message.errorMessage = delta.error;
      } else if (delta.type === "text") {
        if (message.content.at(-1)?.type !== "text") message.content.push({ type: "text", text: "" });
        const index = message.content.length - 1;
        (message.content[index] as { text: string }).text += delta.text;
        yield { type: "text_delta", index, delta: delta.text, partial: snapshot() };
      } else {
        let state = calls.get(delta.key);
        if (!state) {
          state = { index: message.content.length, json: "", parseAt: 0 };
          calls.set(delta.key, state);
          message.content.push({ type: "toolCall", id: delta.id ?? `call_${delta.key}`, name: delta.name ?? "", arguments: {} });
          yield { type: "toolcall_start", index: state.index, partial: snapshot() };
        }
        if (!delta.json) continue;
        state.json += delta.json;
        // 每来一段就从头解析，总耗时按长度的平方涨。长到 2% 才重新解析一次，预览最多落后 2%
        if (state.json.length >= state.parseAt) {
          const args = parsePartialJson(state.json);
          (message.content[state.index] as { arguments: unknown }).arguments = isObject(args) ? args : {};
          state.parseAt = state.json.length * 1.02;
        }
        yield { type: "toolcall_delta", index: state.index, delta: delta.json, partial: snapshot() };
      }
    }
    if (signal?.aborted) throw signal.reason;
    if (!stopped) throw new Error("连接断开：没有收到结束标记");
    const broken = finalize();
    // 截断时参数本来就不完整，保留 length，由循环整批拒绝
    if (broken && message.stopReason !== "length" && message.stopReason !== "error") {
      message.stopReason = "error";
      message.errorMessage = broken;
    }
  } catch (error) {
    finalize();
    message.stopReason = signal?.aborted ? "aborted" : "error";
    message.errorMessage = signal?.aborted ? "已取消" : describe(error);
  }
  yield { type: "done", message };
}

/** fetch 只会说 fetch failed，真正的原因在 cause 里 */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause as { code?: string; message?: string } | undefined;
  return cause ? `${error.message}: ${cause.code ?? cause.message}` : error.message;
}
