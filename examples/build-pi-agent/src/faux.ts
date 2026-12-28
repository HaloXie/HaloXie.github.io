// 假模型：按脚本回话，和真模型走同一个 ModelStream 接口。
import type { AssistantMessage, Message, ModelRequest, ModelStream, StopReason, TextBlock, ToolCall } from "./types.ts";

let nextId = 0;
export const text = (value: string): TextBlock => ({ type: "text", text: value });
export const call = (name: string, args: Record<string, unknown> = {}, id = `call_${++nextId}`): ToolCall => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});
export function reply(...content: (string | TextBlock | ToolCall)[]): AssistantMessage {
  const blocks = content.map((block) => (typeof block === "string" ? text(block) : block));
  return { role: "assistant", content: blocks, stopReason: blocks.some((b) => b.type === "toolCall") ? "toolUse" : "stop" };
}

/** 一步可以是写好的回复，也可以是函数：先看模型收到了什么，再决定说什么 */
export type FauxStep = AssistantMessage | ((request: ModelRequest) => AssistantMessage);
export type FauxModel = { stream: ModelStream; requests: { system: string; messages: Message[]; tools: string[] }[] };

/** chunk：每次吐几个字符；delay：两次之间等多少毫秒 */
export function fauxModel(script: FauxStep[], { chunk = 4, delay = 0 } = {}): FauxModel {
  const requests: FauxModel["requests"] = [];
  const steps = [...script];

  async function* stream(request: ModelRequest, signal?: AbortSignal): ReturnType<ModelStream> {
    // 记下的是当时的快照，之后循环再改消息也不影响断言
    requests.push({ system: request.system, messages: structuredClone(request.messages), tools: request.tools.map((t) => t.name) });
    const step = steps.shift();
    const partial: AssistantMessage = { role: "assistant", content: [], stopReason: "stop" };
    const finish = (stopReason: StopReason, errorMessage?: string) => ({
      type: "done" as const,
      message: { ...structuredClone(partial), stopReason, ...(errorMessage && { errorMessage }) },
    });

    if (!step) return yield finish("error", "脚本用完了：循环比预期多请求了一次");
    let message: AssistantMessage;
    try {
      message = typeof step === "function" ? step(request) : step;
    } catch (error) {
      return yield finish("error", String(error));
    }

    yield { type: "start", partial: structuredClone(partial) };
    for (const [index, block] of message.content.entries()) {
      const source = block.type === "text" ? block.text : JSON.stringify(block.arguments);
      partial.content.push(block.type === "text" ? text("") : { ...block, arguments: {} });
      if (block.type === "toolCall") yield { type: "toolcall_start", index, partial: structuredClone(partial) };
      for (let at = 0; at < source.length; at += chunk) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (signal?.aborted) return yield finish("aborted", "已取消");
        const delta = source.slice(at, at + chunk);
        const current = partial.content[index]!;
        if (current.type === "text") {
          current.text += delta;
          yield { type: "text_delta", index, delta, partial: structuredClone(partial) };
        } else {
          if (at + chunk >= source.length) current.arguments = structuredClone((block as ToolCall).arguments);
          yield { type: "toolcall_delta", index, delta, partial: structuredClone(partial) };
        }
      }
    }
    yield { type: "done", message: structuredClone(message) };
  }
  return { stream, requests };
}
