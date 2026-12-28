// OpenAI Chat Completions 接口。对照 Pi 1.12.0 的 packages/ai/src/api/openai-completions.ts。
import type { Message, ModelStream, StopReason } from "../types.ts";
import { assemble, type Delta } from "./assemble.ts";
import { replayable } from "./replay.ts";
import { postEvents } from "./sse.ts";

export type ModelOptions = { baseUrl: string; apiKey?: string; model: string; maxTokens?: number };

export function openaiModel({ baseUrl, apiKey, model, maxTokens }: ModelOptions): ModelStream {
  return ({ system, messages, tools }, signal) => {
    const body = {
      model,
      stream: true,
      stream_options: { include_usage: true },
      messages: toOpenAI(system, messages),
      ...(maxTokens && { max_completion_tokens: maxTokens }),
      ...(tools.length > 0 && { tools: tools.map(({ name, description, parameters }) => ({ type: "function", function: { name, description, parameters } })) }),
    };
    const headers: Record<string, string> = apiKey ? { authorization: `Bearer ${apiKey}` } : {};
    return assemble(read(postEvents(`${baseUrl}/chat/completions`, headers, body, signal)), signal);
  };
}

export function toOpenAI(system: string, messages: Message[]): object[] {
  const output: object[] = system ? [{ role: "system", content: system }] : [];
  for (const message of replayable(messages)) {
    if (message.role === "user") output.push({ role: "user", content: message.content });
    // 接口没有表示“失败”的字段，isError 到这里就丢了，所以错误文字自己要说清楚
    else if (message.role === "toolResult") output.push({ role: "tool", tool_call_id: message.toolCallId, content: message.content || "（没有输出）" });
    else {
      const text = message.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      const calls = message.content.flatMap((b) =>
        b.type === "toolCall" ? [{ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.arguments) } }] : [],
      );
      output.push({ role: "assistant", content: text || null, ...(calls.length > 0 && { tool_calls: calls }) });
    }
  }
  return output;
}

async function* read(events: AsyncIterable<any>): AsyncGenerator<Delta> {
  for await (const event of events) {
    if (event.error) throw new Error(event.error.message ?? JSON.stringify(event.error));
    if (event.usage) yield { type: "usage", usage: { input: event.usage.prompt_tokens ?? 0, output: event.usage.completion_tokens ?? 0 } };
    const choice = event.choices?.[0];
    if (choice?.delta?.content) yield { type: "text", text: choice.delta.content };
    for (const call of choice?.delta?.tool_calls ?? []) {
      yield { type: "call", key: call.index ?? 0, id: call.id, name: call.function?.name, json: call.function?.arguments ?? "" };
    }
    if (choice?.finish_reason) yield stop(choice.finish_reason);
  }
}

const REASONS: Record<string, StopReason> = { stop: "stop", length: "length", tool_calls: "toolUse", function_call: "toolUse" };
const stop = (reason: string): Delta =>
  REASONS[reason] ? { type: "stop", reason: REASONS[reason] } : { type: "stop", reason: "error", error: `模型停下的原因：${reason}` };
